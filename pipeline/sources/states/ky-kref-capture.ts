// The `ky-kref` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/ky-kref-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples: one candidate's rows of the latest
// general election of each chamber and of a statewide office, and the codes file of every election
// since the floor's) and `check-links` (the statuses of the search page and the election list).
// Test and capture code only: no command imports it. Every list and export is asked for through
// the fetcher's `stream()`, with the project's user agent and every rule of the crawl policy; the
// exports are read in memory, redacted in memory, and only the redacted cut is written. No agency
// is contacted (D-415 row 5).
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
  KY_ELECTION_DATES_URL,
  KY_LIST_MAX_BYTES,
  KY_MAX_BYTES,
  KY_OFFICES,
  KY_SEARCH_PAGE,
  KY_STATE_CODE,
  kyElectionDates,
  kyElectionTypesUrl,
  kyExportUrl,
  kyFilerOf,
  kyKrefProfile,
  kyListDate,
  kyOfficesUrl,
  parseKyList,
  readKyCsv,
} from './ky-kref.ts';
import type { CsvCounts } from './ky-kref.ts';

export const SOURCE_IDS = ['ky-kref-cf'] as const;

const ROWS_PER_FILE = 14;
const HOME_BUCKET = 'data';

/** The three saved exports: each chamber's and one statewide office's. */
export const KY_FIXTURE_GROUPS = ['house', 'senate', 'statewide'] as const;
type Group = (typeof KY_FIXTURE_GROUPS)[number];

/** On a row of anyone but an organisation or a party, these columns take fixture values. */
const PERSON_VALUES: Readonly<Record<string, string>> = {
  'Contributor First Name': 'Fixture',
  'Contributor Last Name': 'Person',
  Occupation: 'Fixture',
  'Other Occupation': '',
  Employer: 'Fixture Organisation',
};
/** On every row these columns take fixture values (an empty one stays empty). */
const EVERY_ROW_VALUES: Readonly<Record<string, string>> = {
  'Address 1': '',
  'Address 2': '',
  City: 'Testville',
  State: 'ZZ',
  Zip: '00000',
  OtherText: '',
  'Spouse Prefix': '',
  'Spouse Last Name': '',
  'Spouse First Name': '',
  'Spouse Middle Initial': '',
  'Spouse Suffix': '',
  'Spouse Occupation': '',
  'Spouse Employer': '',
  'In kind Description': 'Fixture in-kind',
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

async function body(ctx: RunContext, url: string, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', state: KY_STATE_CODE, maxBytes },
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

async function list(ctx: RunContext, url: string): Promise<string[]> {
  const items = parseKyList((await body(ctx, url, KY_LIST_MAX_BYTES)).toString('utf8'));
  if (items === null) throw new CaptureUsageError('a list is not a list of strings');
  return items.map((item) => item.replace(/\s+/gu, ' ').trim());
}

type Table = { header: string[]; rows: string[][]; bytes: Buffer };

async function exportTable(ctx: RunContext, url: string): Promise<Table> {
  const bytes = await body(ctx, url, KY_MAX_BYTES);
  const table: Table = { header: [], rows: [], bytes };
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
  await readKyCsv(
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
  const type = at(table, row, 'Contribution Type');
  return Object.hasOwn(kyKrefProfile.classes, type) ? kyKrefProfile.classes[type] : undefined;
}

function groupOf(office: string): Group | null {
  const found = Object.hasOwn(KY_OFFICES, office) ? KY_OFFICES[office] : undefined;
  if (found === undefined) return null;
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
    for (const [column, value] of Object.entries(PERSON_VALUES)) replace(column, value);
    const organisation = at(table, row, 'From Organization Name');
    if (!named || looksPersonal(organisation)) {
      replace('From Organization Name', 'Fixture Organisation');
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

/** The candidate of a table with most distinct type and mode pairs, and a row of each pair. */
function pickCandidate(table: Table, room: number): string[][] {
  const kinds = new Map<string, Map<string, string[]>>();
  for (const row of table.rows) {
    const filer = kyFilerOf(
      at(table, row, 'Recipient Last Name'),
      at(table, row, 'Recipient First Name'),
      at(table, row, 'Office Sought'),
      at(table, row, 'Location'),
    );
    if (filer === null) continue;
    const byKind = kinds.get(filer.filerId) ?? new Map<string, string[]>();
    const kind = `${at(table, row, 'Contribution Type')}|${at(table, row, 'Contribution Mode')}`;
    if (!byKind.has(kind)) byKind.set(kind, row);
    kinds.set(filer.filerId, byKind);
  }
  const best = [...kinds].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1))[0];
  return best === undefined ? [] : [...best[1].values()].slice(0, room);
}

type Kept = { electionDate: string; electionType: string; office: string; table: Table };

async function captureFixtures(ctx: RunContext, out: string): Promise<void> {
  await mkdir(out, { recursive: true });
  const fetchedAt = ctx.now.toISOString();
  // The search page is the register's browser-mode entry: it is read as a document in the form
  // session, never with a plain request.
  const session = await openFormSession(ctx.fetcher as PipelineFetcher, ctx.log);
  let page = '';
  try {
    ({ html: page } = await session.readDocument({
      url: KY_SEARCH_PAGE,
      state: KY_STATE_CODE,
      maxBytes: 5_000_000,
    }));
  } finally {
    await session.close();
  }
  const options = (name: string): string[] => {
    const select = new RegExp(`<select[^>]*name="${name}"[^>]*>([\\s\\S]*?)</select>`, 'u').exec(
      page,
    )?.[1];
    return [...(select ?? '').matchAll(/<option[^>]*value="([^"]*)"/gu)].map((m) => m[1] ?? '');
  };
  const pageTypes = options('ContributionTypes');
  const pageModes = options('ContributionMode');

  const listedDates = await list(ctx, KY_ELECTION_DATES_URL);
  const dates = kyElectionDates(listedDates);
  const types = new Map<string, number>();
  const modes = new Map<string, number>();
  const offices = new Map<string, number>();
  const exports: Record<string, { rows: number; bytes: number }> = {};
  const lists: { types: Record<string, string[]>; offices: Record<string, string[]> } = {
    types: {},
    offices: {},
  };
  let header: string[] = [];
  const kept = new Map<Group, Kept>();
  for (const electionDate of dates) {
    const electionTypes = await list(ctx, kyElectionTypesUrl(electionDate));
    lists.types[electionDate] = electionTypes;
    for (const electionType of electionTypes) {
      const officeList = await list(ctx, kyOfficesUrl(electionDate, electionType));
      lists.offices[`${electionDate}|${electionType}`] = officeList;
      for (const office of officeList) {
        const group = groupOf(office);
        if (group === null) continue;
        const table = await exportTable(ctx, kyExportUrl(electionDate, electionType, office));
        if (table.header.length > 0) header = table.header;
        bump(offices, office);
        for (const row of table.rows) {
          bump(types, at(table, row, 'Contribution Type'));
          bump(modes, at(table, row, 'Contribution Mode'));
        }
        exports[`${electionDate}|${electionType}|${office}`] = {
          rows: table.rows.length,
          bytes: table.bytes.length,
        };
        print(`${electionDate} ${electionType} ${office}: ${String(table.rows.length)} rows`);
        const keep =
          electionDate <= ctx.today &&
          electionType === 'GENERAL' &&
          table.rows.length > 0 &&
          (group !== 'statewide' ||
            (KY_OFFICES[office]?.officeType !== 'state-appellate-judge' &&
              kept.get(group)?.electionDate !== electionDate));
        if (keep) kept.set(group, { electionDate, electionType, office, table });
      }
    }
  }
  for (const group of KY_FIXTURE_GROUPS) {
    if (!kept.has(group)) throw new CaptureUsageError(`no general election export for ${group}`);
  }

  // The cut: one candidate of each saved export, and one organisation under two spellings.
  const cuts = KY_FIXTURE_GROUPS.map((group) => {
    const saved = kept.get(group);
    if (saved === undefined) throw new CaptureUsageError(`no export for ${group}`);
    return { group, saved, rows: pickCandidate(saved.table, ROWS_PER_FILE - 2) };
  });
  const spellings = new Map<string, Map<string, { cut: number; row: string[] }>>();
  cuts.forEach(({ saved }, cut) => {
    for (const row of saved.table.rows) {
      if (categoryOf(saved.table, row) !== 'organisation') continue;
      if (at(saved.table, row, 'Contributor First Name') !== '') continue;
      const name = at(saved.table, row, 'From Organization Name');
      if (name === '' || looksPersonal(name)) continue;
      const forms =
        spellings.get(nameKey(name)) ?? new Map<string, { cut: number; row: string[] }>();
      if (!forms.has(spellingKey(name))) forms.set(spellingKey(name), { cut, row });
      spellings.set(nameKey(name), forms);
    }
  });
  const two = [...spellings].find(([, forms]) => forms.size > 1);
  if (two === undefined) fail('no organisation filed under two spellings');
  for (const { cut, row } of two === undefined ? [] : [...two[1].values()].slice(0, 2)) {
    const target = cuts[cut];
    if (target !== undefined && !target.rows.includes(row)) target.rows.push(row);
  }

  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }
  const fixtureLists: {
    dates: string[];
    types: Record<string, string[]>;
    offices: Record<string, string[]>;
  } = { dates: [], types: {}, offices: {} };
  for (const { group, saved, rows } of cuts) {
    const { text, originals, kept: count } = redactUntilClean(saved.table, rows);
    const left = [...originals].filter((value) => text.includes(value));
    if (left.length > 0) {
      throw new CaptureUsageError(
        `${group}: ${String(left.length)} original values remain; nothing written`,
      );
    }
    const listDate = kyListDate(saved.electionDate);
    if (!fixtureLists.dates.includes(listDate)) fixtureLists.dates.push(listDate);
    fixtureLists.types[saved.electionDate] = [saved.electionType];
    const key = `${saved.electionDate}|${saved.electionType}`;
    fixtureLists.offices[key] = [...(fixtureLists.offices[key] ?? []), saved.office, 'SHERIFF'];
    await writeFixture(join(out, `export-${group}.csv`), Buffer.from(text, 'utf8'), {
      url: kyExportUrl(saved.electionDate, saved.electionType, saved.office),
      fetchedAt,
      contentType: 'text/csv',
      originalSha256: createHash('sha256').update(saved.table.bytes).digest('hex'),
      transformations: [
        `cut to ${String(count)} rows of the ${saved.electionDate} ${saved.electionType.toLowerCase()} export for ${saved.office}: one candidate's types and modes and an organisation's spellings`,
        "redacted: individuals' and candidates' own names, occupations and employers, and every spouse's, replaced by fixture values",
        'redacted: every address, city, state, ZIP code, other text and in-kind description replaced by fixture values',
        'candidates, offices, districts, elections, types, modes, dates, amounts and statements as filed; lines end in LF',
      ],
    });
  }
  for (const key of Object.keys(fixtureLists.offices)) {
    fixtureLists.offices[key] = [...new Set(fixtureLists.offices[key])].sort();
  }
  const codes = {
    header,
    pageContributionTypes: pageTypes,
    pageContributionModes: pageModes,
    electionDates: listedDates,
    exports,
    offices: sorted(offices),
    contributionTypes: sorted(types),
    contributionModes: sorted(modes),
    lists,
    fixtureLists,
  };
  await writeFixture(join(out, 'codes.json'), Buffer.from(`${JSON.stringify(codes, null, 2)}\n`), {
    url: KY_SEARCH_PAGE,
    fetchedAt,
    contentType: 'application/json',
  });
  print(`wrote ${String(cuts.length + 1)} fixtures`);
}

async function checkLinks(ctx: RunContext): Promise<void> {
  const session = await openFormSession(ctx.fetcher as PipelineFetcher, ctx.log);
  try {
    const page = await session.readDocument({
      url: KY_SEARCH_PAGE,
      state: KY_STATE_CODE,
      maxBytes: 5_000_000,
    });
    print(`${String(page.status)} ${KY_SEARCH_PAGE}`);
  } finally {
    await session.close();
  }
  for (const url of [KY_ELECTION_DATES_URL]) {
    const result = await ctx.fetcher.stream(
      { url, class: 'dataset', state: KY_STATE_CODE, maxBytes: 5_000_000 },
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

export async function runKyKrefCapture(argv: readonly string[]): Promise<number> {
  const [mode, ...rest] = argv;
  const outAt = rest.indexOf('--out');
  const out = outAt >= 0 ? (rest[outAt + 1] ?? null) : null;
  if (mode !== 'check-links' && !(mode === 'fixtures' && out !== null)) {
    fail('usage: ky-kref-capture.ts fixtures --out <dir> | check-links');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("ky-kref-capture never uses the pipeline's home");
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
  process.exitCode = await runKyKrefCapture(process.argv.slice(2));
}

// The `az-sos` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/az-sos-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples of the latest cycle and the codes
// file of every cycle since the floor's) and `check-links` (the statuses of the Advanced Search page
// and one export). Test and capture code only: no command imports it. Every export is asked for
// through the fetcher's `stream()`, with the project's user agent and every rule of the crawl
// policy; the exports are read in memory, redacted in memory, and only the redacted cut is written,
// re-encoded as UTF-8. No agency is contacted (D-415 row 5).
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
import { loadSources } from '../../lib/data-files.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { spellingKey } from '../../money/state/rows.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  AZ_DATASET_ID,
  AZ_MAX_BYTES,
  AZ_SEARCH_PAGE,
  azCyclesThrough,
  azExportUrl,
  azSosProfile,
  committeeKey,
  readAzCsv,
} from './az-sos.ts';
import type { CsvCounts } from './az-sos.ts';

export const SOURCE_IDS = ['az-sos-cf'] as const;

const ROWS_MAX = 20;
const HOME_BUCKET = 'data';

/** The offices whose latest-cycle income exports are cut: two chambers' districts and one statewide office. */
export const AZ_FIXTURE_OFFICES = ['3101', '3201', '2020'] as const;

/** The fixture files `fixtures` writes, each with its sidecar. */
export const AZ_FIXTURE_NAMES = [
  'reports.csv',
  ...AZ_FIXTURE_OFFICES.map((office) => `income-${office}.csv`),
  'codes.json',
] as const;

/** On an individual's row (and the candidate's own) these columns take fixture values. */
const INDIVIDUAL_VALUES: Readonly<Record<string, string>> = {
  TransactionName: 'Fixture Person',
  Occupation: 'Fixture',
  Employer: 'Fixture Organisation',
};
/** On every income row the place columns take fixture values. */
const EVERY_ROW_VALUES: Readonly<Record<string, string>> = {
  City: 'Testville',
  State: 'ZZ',
  ZipCode: '00000',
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

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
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

function nameKey(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]+/gu, '');
}

type Table = { header: string[]; rows: string[][]; bytes: Buffer };

/** One export, read whole into memory (the capture's own cut needs every row). */
async function exportTable(ctx: RunContext, url: string): Promise<Table> {
  const chunks: Buffer[] = [];
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', state: 'AZ', maxBytes: AZ_MAX_BYTES },
    async (body) => {
      for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`export refused or failed: ${result.kind}`);
  }
  const bytes = Buffer.concat(chunks);
  const table: Table = { header: [], rows: [], bytes };
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
  await readAzCsv(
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

/** The redacted copy of each row, and every original value the redaction removed. */
function redactIncome(
  table: Table,
  rows: readonly string[][],
): { written: string[][]; originals: Set<string>; perRow: Set<string>[] } {
  const originals = new Set<string>();
  const perRow: Set<string>[] = [];
  const written = rows.map((row) => {
    const out = [...row];
    const removed = new Set<string>();
    perRow.push(removed);
    const type = at(table, row, 'TransactionType');
    const category = Object.hasOwn(azSosProfile.classes, type)
      ? azSosProfile.classes[type]
      : undefined;
    const personal = category !== 'organisation' && category !== 'party_caucus';
    // An individual's own values are the ones that must not remain anywhere in the cut.
    const replace = (column: string, value: string, track: boolean): void => {
      const i = table.header.indexOf(column);
      if (i < 0) return;
      const original = (row[i] ?? '').trim();
      if (track && original !== '' && original !== value && original.length >= 4) {
        originals.add(original);
        removed.add(original);
      }
      out[i] = value;
    };
    for (const [column, value] of Object.entries(EVERY_ROW_VALUES)) {
      replace(column, value, personal && column === 'ZipCode');
    }
    if (personal) {
      for (const [column, value] of Object.entries(INDIVIDUAL_VALUES)) replace(column, value, true);
    } else if (looksPersonal(at(table, row, 'TransactionName'))) {
      replace('TransactionName', 'Fixture Organisation', true);
    }
    return out;
  });
  return { written, originals, perRow };
}

/** The cut with every row left out whose removed value still appears in a kept field, redacted. */
function redactUntilClean(
  table: Table,
  rows: readonly string[][],
): { text: string; written: string[][]; originals: Set<string>; left: number } {
  let cut = [...rows];
  for (;;) {
    const { written, originals, perRow } = redactIncome(table, cut);
    const text = csv(table.header, written);
    const leaking = new Set(
      perRow.flatMap((values, i) => ([...values].some((value) => text.includes(value)) ? [i] : [])),
    );
    if (leaking.size === 0) {
      return { text, written, originals, left: rows.length - cut.length };
    }
    cut = cut.filter((_, i) => !leaking.has(i));
  }
}

/** The committee of an export with most distinct transaction types, and its rows of each type. */
function pickCommittee(table: Table, room: number): string[][] {
  const kinds = new Map<string, Map<string, string[]>>();
  for (const row of table.rows) {
    const committee = at(table, row, 'CommitteeName');
    const byType = kinds.get(committee) ?? new Map<string, string[]>();
    if (!byType.has(at(table, row, 'TransactionType'))) {
      byType.set(at(table, row, 'TransactionType'), row);
    }
    kinds.set(committee, byType);
  }
  const best = [...kinds].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1))[0];
  return best === undefined ? [] : [...best[1].values()].slice(0, room);
}

async function captureFixtures(ctx: RunContext, out: string): Promise<void> {
  await mkdir(out, { recursive: true });
  const fetchedAt = ctx.now.toISOString();
  const cycles = azCyclesThrough(ctx.today);
  const latest = cycles.at(-1);
  if (latest === undefined) throw new CaptureUsageError('no cycle to read');

  // The codes file: every cycle's statewide and legislative income exports, counted by type.
  const types = new Map<string, number>();
  const exports: Record<string, { officeTypeId: string; rows: number; bytes: number }> = {};
  let headers: string[] = [];
  for (const { cycle, cycleId } of cycles) {
    for (const officeTypeId of ['1', '2']) {
      const table = await exportTable(
        ctx,
        azExportUrl({
          category: 'Income',
          cycle,
          cycleId,
          today: ctx.today,
          officeId: '',
          officeTypeId,
        }),
      );
      headers = table.header;
      for (const row of table.rows) {
        const type = at(table, row, 'TransactionType');
        types.set(type, (types.get(type) ?? 0) + 1);
      }
      exports[`${String(cycle)}-${officeTypeId}`] = {
        officeTypeId,
        rows: table.rows.length,
        bytes: table.bytes.length,
      };
      print(
        `cycle ${String(cycle)} office type ${officeTypeId}: ${String(table.rows.length)} rows`,
      );
    }
  }

  // The cut: one committee of each fixture office, and one organisation under two spellings.
  const offices: { office: string; table: Table; rows: string[][] }[] = [];
  for (const office of AZ_FIXTURE_OFFICES) {
    const table = await exportTable(
      ctx,
      azExportUrl({
        category: 'Income',
        cycle: latest.cycle,
        cycleId: latest.cycleId,
        today: ctx.today,
        officeId: office,
      }),
    );
    offices.push({ office, table, rows: pickCommittee(table, ROWS_MAX - 4) });
  }
  const spellings = new Map<string, Map<string, { office: number; row: string[] }>>();
  offices.forEach(({ table }, office) => {
    for (const row of table.rows) {
      const type = at(table, row, 'TransactionType');
      if (azSosProfile.classes[type] !== 'organisation') continue;
      const name = at(table, row, 'TransactionName');
      if (name === '' || looksPersonal(name)) continue;
      const forms =
        spellings.get(nameKey(name)) ?? new Map<string, { office: number; row: string[] }>();
      if (!forms.has(spellingKey(name))) forms.set(spellingKey(name), { office, row });
      spellings.set(nameKey(name), forms);
    }
  });
  const two = [...spellings].find(([, forms]) => forms.size > 1);
  if (two === undefined) fail('income: no organisation filed under two spellings');
  for (const { office, row } of two === undefined ? [] : [...two[1].values()].slice(0, 2)) {
    const target = offices[office];
    if (target !== undefined && !target.rows.includes(row)) target.rows.push(row);
  }

  const reports = await exportTable(
    ctx,
    azExportUrl({
      category: 'Reports',
      cycle: latest.cycle,
      cycleId: latest.cycleId,
      today: ctx.today,
      officeId: '',
    }),
  );
  const committees = new Set(
    offices.flatMap(({ table, rows }) =>
      rows.map((row) => committeeKey(at(table, row, 'CommitteeName'))),
    ),
  );
  // Each committee's reports, a few each, so every committee of the cut is registered.
  const perCommittee = new Map<string, number>();
  const reportRows = reports.rows.filter((row) => {
    const key = committeeKey(at(reports, row, 'FilerName'));
    if (!committees.has(key) || (perCommittee.get(key) ?? 0) >= 3) return false;
    perCommittee.set(key, (perCommittee.get(key) ?? 0) + 1);
    return true;
  });

  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }
  for (const { office, table, rows } of offices) {
    const { written, originals, text, left: leftOut } = redactUntilClean(table, rows);
    if (leftOut > 0)
      print(
        `income-${office}: left out ${String(leftOut)} rows whose removed values appear in kept fields`,
      );
    const left = [...originals].filter((value) => text.includes(value));
    if (left.length > 0) {
      throw new CaptureUsageError(
        `income-${office}: ${String(left.length)} original values remain; nothing written`,
      );
    }
    await writeFixture(join(out, `income-${office}.csv`), Buffer.from(text, 'utf8'), {
      url: azExportUrl({
        category: 'Income',
        cycle: latest.cycle,
        cycleId: latest.cycleId,
        today: ctx.today,
        officeId: office,
      }),
      fetchedAt,
      contentType: 'text/csv',
      originalSha256: sha256(table.bytes),
      transformations: [
        `cut to ${String(written.length)} rows of office ${office} in the ${String(latest.cycle)} cycle: one committee's types and an organisation's spellings`,
        "redacted: individuals' and candidates' own names, employers and occupations replaced by fixture values",
        'redacted: every city, state and ZIP code replaced by fixture values',
        're-encoded from UTF-16LE to UTF-8; candidates, committees, types, dates and amounts as filed',
      ],
    });
  }
  await writeFixture(
    join(out, 'reports.csv'),
    Buffer.from(csv(reports.header, reportRows), 'utf8'),
    {
      url: azExportUrl({
        category: 'Reports',
        cycle: latest.cycle,
        cycleId: latest.cycleId,
        today: ctx.today,
        officeId: '',
      }),
      fetchedAt,
      contentType: 'text/csv',
      originalSha256: sha256(reports.bytes),
      transformations: [
        `cut to ${String(reportRows.length)} reports of the cut's committees in the ${String(latest.cycle)} cycle`,
        're-encoded from UTF-16LE to UTF-8; every value as filed (filers, reports, periods, dates)',
      ],
    },
  );
  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify({ header: headers, exports, transactionTypes: sorted(types) }, null, 2)}\n`,
      'utf8',
    ),
    { url: AZ_SEARCH_PAGE, fetchedAt, contentType: 'application/json' },
  );
  print(`wrote ${String(AZ_FIXTURE_NAMES.length)} fixtures`);
}

async function checkLinks(ctx: RunContext): Promise<void> {
  const latest = azCyclesThrough(ctx.today).at(-1);
  if (latest === undefined) throw new CaptureUsageError('no cycle to read');
  const url = azExportUrl({
    category: 'Income',
    cycle: latest.cycle,
    cycleId: latest.cycleId,
    today: ctx.today,
    officeId: '2000',
  });
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', state: 'AZ', maxBytes: AZ_MAX_BYTES },
    async (body) => {
      let bytes = 0;
      for await (const chunk of body as AsyncIterable<Buffer>) bytes += chunk.length;
      print(`${String(bytes)} bytes`);
      return 'done';
    },
  );
  print(
    `${result.kind === 'streamed' ? String(result.status) : result.kind} governor income export`,
  );
}

/** Runs one mode; 2 on a usage error, a refused capture or the pipeline's home bucket. */
export async function runAzSosCapture(argv: readonly string[]): Promise<number> {
  const [mode, ...rest] = argv;
  const outAt = rest.indexOf('--out');
  const out = outAt < 0 ? null : (rest[outAt + 1] ?? null);
  if (mode !== 'fixtures' && mode !== 'check-links') {
    fail('usage: az-sos-capture.ts fixtures --out <dir> | check-links');
    return 2;
  }
  if (mode === 'fixtures' && out === null) {
    fail('fixtures needs --out <dir>');
    return 2;
  }
  const entry = (await loadSources()).find((item) => item.id === AZ_DATASET_ID);
  if (entry === undefined || entry.forbidden || entry.link_only === true) {
    fail(`${AZ_DATASET_ID} is not cleared in the register`);
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("az-sos-capture never uses the pipeline's home");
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
  process.exitCode = await runAzSosCapture(process.argv.slice(2));
}

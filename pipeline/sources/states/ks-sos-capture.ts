// The `ks-sos` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/ks-sos-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved sample of the latest year's export, cut to two
// candidates, and the codes file of every year since the floor's) and `check-links` (the status of
// the Contribution search page). Test and capture code only: no command imports it. Every export is
// asked for in the pipeline's form session, with the project's user agent and every rule of the
// crawl policy; the exports are read in memory, redacted in memory, and only the redacted cut is
// written. No agency is contacted (D-415 row 5).
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { openFormSession, pacing } from '../../lib/fetch/form-export.ts';
import type { FormSession } from '../../lib/fetch/form-export.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  KS_DOWNLOAD_TIMEOUT_MS,
  KS_EXPORT_CONTROL,
  KS_EXPORT_VISIBLE_TIMEOUT_MS,
  KS_MAX_BYTES,
  KS_SEARCH_PAGE,
  KS_STATE_CODE,
  ksFilerId,
  ksHeader,
  ksSearchSteps,
  ksText,
  ksYearsThrough,
} from './ks-sos.ts';

export const SOURCE_IDS = ['ks-sos-cf'] as const;

const ROWS_PER_FILER = 9;
const HOME_BUCKET = 'data';

/** The contributor's cells: each takes a fixture value in the cut. */
const REDACTED_CELLS: Readonly<Record<string, string>> = {
  Contributor: 'Fixture Person',
  Address: '',
  Address2: '',
  City: 'Testville',
  State: 'ZZ',
  Zip: '00000',
  Occupation: 'Fixture',
  Industry: '',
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

function sorted(counts: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** One row of an export: its whole `<tr>` and its cells by span field. */
type Block = { html: string; cells: Record<string, string> };

const ROW = /<tr\b[^>]*>[\s\S]*?<\/tr>/giu;
const SPAN = /(<span\b[^>]*\bid="lbl([A-Za-z0-9]+)_\d+"[^>]*>)([^<]*)(<\/span>)/gu;

function blocksOf(html: string): { head: string; rows: Block[]; tail: string } {
  const all = [...html.matchAll(ROW)];
  const first = all[0];
  if (first === undefined) return { head: html, rows: [], tail: '' };
  const lastMatch = all[all.length - 1];
  const end = (lastMatch?.index ?? 0) + (lastMatch?.[0].length ?? 0);
  return {
    head: html.slice(0, first.index + first[0].length),
    rows: all.slice(1).map((match) => ({
      html: match[0],
      cells: Object.fromEntries(
        [...match[0].matchAll(SPAN)].map((span) => [span[2] ?? '', ksText(span[3] ?? '')]),
      ),
    })),
    tail: html.slice(end),
  };
}

/** The row with each contributor cell replaced; `removed` gets each original value replaced. */
function redactRow(block: Block, removed: Set<string>): string {
  return block.html.replace(
    SPAN,
    (whole, open: string, field: string, value: string, close: string) => {
      let replacement: string | undefined = Object.hasOwn(REDACTED_CELLS, field)
        ? REDACTED_CELLS[field]
        : undefined;
      if (field === 'InKindDescription' && ksText(value) !== '') replacement = 'Fixture in-kind';
      if (replacement === undefined) return whole;
      const original = ksText(value);
      if (original !== '' && original !== replacement && original.length >= 4)
        removed.add(original);
      return `${open}${replacement}${close}`;
    },
  );
}

/** The cut: two candidates' rows, as many tenders as each has, with an in-kind row where one exists. */
function pickRows(rows: readonly Block[]): Block[] {
  const byFiler = new Map<string, Block[]>();
  for (const row of rows) {
    const id = ksFilerId(row.cells['CandName'] ?? '');
    if (id === '') continue;
    byFiler.set(id, [...(byFiler.get(id) ?? []), row]);
  }
  const kinds = (list: readonly Block[]): Map<string, Block> => {
    const out = new Map<string, Block>();
    for (const row of list) {
      const kind = `${row.cells['TypeofTender'] ?? ''}|${(row.cells['InKindAmount'] ?? '') === '' ? 'cash' : 'in-kind'}`;
      if (!out.has(kind)) out.set(kind, row);
    }
    return out;
  };
  const ranked = [...byFiler]
    .map(([id, list]) => ({ id, list, kinds: kinds(list) }))
    .sort((a, b) => b.kinds.size - a.kinds.size || (a.id < b.id ? -1 : 1));
  const cut: Block[] = [];
  for (const { list, kinds: found } of ranked.slice(0, 2)) {
    const chosen = [...found.values()];
    for (const row of list) {
      if (chosen.length >= ROWS_PER_FILER) break;
      if (!chosen.includes(row)) chosen.push(row);
    }
    cut.push(...chosen.slice(0, ROWS_PER_FILER));
  }
  return cut;
}

function pipelineFetcherOf(fetcher: RunContext['fetcher']): PipelineFetcher {
  return fetcher as PipelineFetcher;
}

async function exportYear(session: FormSession, year: number, today: string): Promise<Uint8Array> {
  const { bytes } = await session.exportAfterForm({
    pageUrl: KS_SEARCH_PAGE,
    state: KS_STATE_CODE,
    steps: ksSearchSteps(year, today),
    exportSelector: KS_EXPORT_CONTROL,
    exportVisibleTimeoutMs: KS_EXPORT_VISIBLE_TIMEOUT_MS,
    downloadTimeoutMs: KS_DOWNLOAD_TIMEOUT_MS,
    maxBytes: KS_MAX_BYTES,
  });
  return bytes;
}

async function captureFixtures(ctx: RunContext, out: string): Promise<void> {
  await mkdir(out, { recursive: true });
  const fetchedAt = ctx.now.toISOString();
  const session = await openFormSession(pipelineFetcherOf(ctx.fetcher), ctx.log);
  const tenders = new Map<string, number>();
  const exports: Record<string, { rows: number; bytes: number; candidates: number }> = {};
  let header: string[] = [];
  let latest: { year: number; html: string; sha256: string } | null = null;
  try {
    for (const year of ksYearsThrough(ctx.today)) {
      const bytes = await exportYear(session, year, ctx.today);
      const html = Buffer.from(bytes).toString('utf8');
      header = ksHeader(html);
      const { rows } = blocksOf(html);
      const candidates = new Set<string>();
      for (const row of rows) {
        const tender = row.cells['TypeofTender'] ?? '';
        tenders.set(tender, (tenders.get(tender) ?? 0) + 1);
        candidates.add(ksFilerId(row.cells['CandName'] ?? ''));
      }
      exports[String(year)] = {
        rows: rows.length,
        bytes: bytes.length,
        candidates: candidates.size,
      };
      print(`year ${String(year)}: ${String(rows.length)} rows, ${String(bytes.length)} bytes`);
      if (rows.length > 0) {
        latest = { year, html, sha256: createHash('sha256').update(bytes).digest('hex') };
      }
    }
    print(`pacing ${JSON.stringify(pacing(session.requestLog()))}`);
  } finally {
    await session.close();
  }
  if (latest === null) throw new CaptureUsageError('no year holds a row');

  const { head, rows, tail } = blocksOf(latest.html);
  let cut = pickRows(rows);
  let text = '';
  let originals = new Set<string>();
  for (;;) {
    originals = new Set<string>();
    const perRow = cut.map((row) => {
      const removed = new Set<string>();
      const written = redactRow(row, removed);
      for (const value of removed) originals.add(value);
      return { written, removed };
    });
    text = `${head}\n${perRow.map((row) => row.written).join('\n')}\n${tail}`.replace(
      /\r\n?/gu,
      '\n',
    );
    const leaking = new Set(
      perRow.flatMap((row, i) =>
        [...row.removed].some((value) => text.includes(value)) ? [i] : [],
      ),
    );
    if (leaking.size === 0) break;
    print(`left out ${String(leaking.size)} rows whose removed values appear in kept cells`);
    cut = cut.filter((_, i) => !leaking.has(i));
  }
  const left = [...originals].filter((value) => text.includes(value));
  if (left.length > 0) {
    throw new CaptureUsageError(`${String(left.length)} original values remain; nothing written`);
  }

  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }
  const name = `contributions-${String(latest.year)}.html`;
  await writeFixture(join(out, name), Buffer.from(text, 'utf8'), {
    url: KS_SEARCH_PAGE,
    fetchedAt,
    contentType: 'text/html',
    originalSha256: latest.sha256,
    transformations: [
      `cut to ${String(cut.length)} rows of two candidates in ${String(latest.year)}: each candidate's tenders and an in-kind row`,
      "redacted: every contributor's name, address, city, state, ZIP code, occupation and industry replaced by fixture values, and each in-kind description",
      "candidates, dates, tenders, amounts and periods as filed; the export's table head and markup as sent, its lines ending in LF",
    ],
  });
  const codes = {
    header,
    exports,
    tenders: sorted(tenders),
  };
  await writeFixture(join(out, 'codes.json'), Buffer.from(`${JSON.stringify(codes, null, 2)}\n`), {
    url: KS_SEARCH_PAGE,
    fetchedAt,
    contentType: 'application/json',
  });
  print(`wrote 2 fixtures: ${String(cut.length)} rows`);
}

async function checkLinks(ctx: RunContext): Promise<void> {
  const session = await openFormSession(pipelineFetcherOf(ctx.fetcher), ctx.log);
  try {
    const page = await session.readDocument({
      url: KS_SEARCH_PAGE,
      state: KS_STATE_CODE,
      maxBytes: 5_000_000,
    });
    print(`${String(page.status)} ${KS_SEARCH_PAGE}`);
  } finally {
    await session.close();
  }
}

export async function runKsSosCapture(argv: readonly string[]): Promise<number> {
  const [mode, ...rest] = argv;
  const outAt = rest.indexOf('--out');
  const out = outAt >= 0 ? (rest[outAt + 1] ?? null) : null;
  if (mode !== 'check-links' && !(mode === 'fixtures' && out !== null)) {
    fail('usage: ks-sos-capture.ts fixtures --out <dir> | check-links');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("ks-sos-capture never uses the pipeline's home");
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
  process.exitCode = await runKsSosCapture(process.argv.slice(2));
}

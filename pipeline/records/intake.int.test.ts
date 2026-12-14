// `records-intake` over the saved Open States dump excerpts against the test store: read by byte
// range through the real fetcher and a fake transport, and from the same excerpts in the restore
// layout. The two reports agree but for their source, and the bucket gains nothing but the
// fetcher's robots answers.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { makeFetcher, removeStateDirs } from '../lib/fetch/test-fakes.ts';
import { repoRoot } from '../lib/paths.ts';
import { dumpUrl } from '../sources/openstates-dump/range.ts';
import { rangeHandler } from '../sources/openstates-dump/testing-dump.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { IntakeReportSchema } from './intake-schemas.ts';
import type { IntakeReport } from './intake-schemas.ts';
import { parseIntakeArgs, runRecordsIntake } from './intake.ts';
import type { IntakeArgs } from './intake.ts';
import { excerptDump, readExcerpts, writeRestoredTables } from './openstates.fixtures.ts';

const NOW = new Date('2026-12-03T12:00:00.000Z');
const restoreDeps = {
  repoRoot: repoRoot(),
  now: NOW,
  ctx: null,
  isIgnored: () => Promise.resolve(true),
  print: () => undefined,
  printError: () => undefined,
};
const CASE_MS = 300_000;

let work: string;
let bucket: DataBucket;
let before: Set<string>;

const args = (argv: readonly string[]): IntakeArgs => {
  const parsed = parseIntakeArgs(argv, repoRoot());
  if ('error' in parsed) throw new Error(parsed.error);
  return parsed;
};

async function keys(): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list('')) out.push(info.key);
  return out.sort();
}

const report = (out: string): IntakeReport =>
  IntakeReportSchema.parse(JSON.parse(readFileSync(join(out, 'intake.json'), 'utf8')));

/** A run that reads the dump by byte range; `files` are the dump files the fake transport serves. */
async function fetchRun(
  argv: readonly string[],
  files: Readonly<Record<string, Uint8Array>>,
  opts: { ignoreRange?: boolean } = {},
) {
  const { log, lines } = captureLogger();
  const made = await makeFetcher({ handler: rangeHandler(files, opts), bucket, log });
  const ctx = fixtureContext({
    bucket,
    fetcher: made.fetcher,
    now: NOW,
    log,
    runId: 'records-intake-int',
  });
  const code = await runRecordsIntake(args(argv), {
    repoRoot: repoRoot(),
    now: NOW,
    ctx,
    isIgnored: () => Promise.resolve(true),
    log,
    print: () => undefined,
    printError: () => undefined,
  });
  return { code, lines, transport: made.transport };
}

beforeAll(async () => {
  await resetStorage();
  bucket = (await getTestBucket('data')).bucket;
  work = mkdtempSync(join(tmpdir(), 'records-intake-int-'));
  before = new Set(await keys());
}, CASE_MS);

afterAll(async () => {
  await removeStateDirs();
  rmSync(work, { recursive: true, force: true });
});

describe('records-intake over the dump excerpts', { timeout: CASE_MS }, () => {
  it('the dump and the restore layout give the same report but for the source', async () => {
    const excerpts = await readExcerpts();
    const fromDump = join(work, 'dump-out');
    const extract = join(work, 'extract');
    const fetched = await fetchRun(
      ['--state', 'NC,TX', '--out', fromDump, '--extract-to', extract],
      { [dumpUrl('2026-11')]: excerptDump(excerpts) },
    );
    expect(fetched.code).toBe(0);
    const dumpReport = report(fromDump);
    expect(dumpReport.source).toMatchObject({
      transport: 'fetch',
      month: '2026-11',
      url: dumpUrl('2026-11'),
      fetched_at: NOW.toISOString(),
    });
    expect(dumpReport.states.map((s) => s.state)).toEqual(['NC', 'TX']);
    expect(dumpReport.states[0]?.chambers.map((c) => c.body)).toEqual([
      'nc-house',
      'nc-senate',
      'nc-legislature',
    ]);
    const total = dumpReport.states
      .flatMap((s) => s.chambers)
      .reduce((n, c) => n + c.vote_events.total, 0);
    expect(total).toBeGreaterThan(0);

    const restored = join(work, 'restore');
    mkdirSync(restored);
    await writeRestoredTables(excerpts, restored);
    const fromRestore = join(work, 'restore-out');
    const { log } = captureLogger();
    const code = await runRecordsIntake(
      args([
        '--state',
        'NC,TX',
        '--out',
        fromRestore,
        '--from-restore',
        restored,
        '--month',
        '2026-11',
      ]),
      { ...restoreDeps, log },
    );
    expect(code).toBe(0);
    const restoreReport = report(fromRestore);
    expect(restoreReport.source).toMatchObject({ transport: 'restore', fetched_at: null });
    expect(restoreReport.states).toEqual(dumpReport.states);
    for (const state of ['nc', 'tx']) {
      expect(readdirSync(join(fromRestore, state)).sort()).toEqual(
        readdirSync(join(fromDump, state)).sort(),
      );
      for (const file of readdirSync(join(fromDump, state))) {
        expect(readFileSync(join(fromRestore, state, file), 'utf8')).toBe(
          readFileSync(join(fromDump, state, file), 'utf8'),
        );
      }
    }

    // The extract is a restore folder that gives the same report, and holds no contact or identifier line.
    const month = join(extract, '2026-11');
    for (const file of readdirSync(month)) {
      expect(readFileSync(join(month, file), 'utf8')).not.toMatch(
        /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
      );
    }
    expect(
      readFileSync(join(month, 'opencivicdata_personidentifier.copy'), 'utf8')
        .split('\n')
        .filter((line) => line !== ''),
    ).toHaveLength(2);
    const fromExtract = join(work, 'extract-out');
    expect(
      await runRecordsIntake(
        args([
          '--state',
          'NC,TX',
          '--out',
          fromExtract,
          '--from-restore',
          month,
          '--month',
          '2026-11',
        ]),
        { ...restoreDeps, log },
      ),
    ).toBe(0);
    expect(report(fromExtract).states).toEqual(dumpReport.states);
    expect(report(fromExtract).source.fetched_at).toBe(NOW.toISOString());

    // Only the fetcher's robots answers reach the bucket: no stage output, cursor or queue.
    const added = (await keys()).filter((key) => !before.has(key));
    expect(added.length).toBeGreaterThan(0);
    expect(added.every((key) => key.startsWith('cache/robots/'))).toBe(true);
  });

  it('a month the source does not hold fails with its code and writes nothing', async () => {
    const out = join(work, 'missing-out');
    const run = await fetchRun(['--state', 'NC', '--out', out], {});
    expect(run.code).toBe(1);
    const events = run.lines.map((line) => line.parsed['reason'] ?? line.parsed['event']);
    expect(events).toContain('dump_not_found');
    expect(readdirSync(work)).not.toContain('missing-out');
  });

  it('a dump the range reads cannot use asks for a local download and restore', async () => {
    const excerpts = await readExcerpts();
    const out = join(work, 'refused-out');
    const run = await fetchRun(
      ['--state', 'NC', '--out', out],
      { [dumpUrl('2026-11')]: excerptDump(excerpts) },
      { ignoreRange: true },
    );
    expect(run.code).toBe(1);
    const events = run.lines.map((line) => line.parsed['reason'] ?? line.parsed['event']);
    expect(events).toContain('dump_range_refused');
    expect(events).toContain('intake.local_fetch_requested');
    expect(readdirSync(work)).not.toContain('refused-out');
  });
});

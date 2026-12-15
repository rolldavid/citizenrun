// PIPE-money-categories, `money-categories` (D-946, D-945): the arguments, the modes in order, the
// `changed` line, the dry run, the last good output kept on a failure and the bulk pass's counts.
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { parseArgs } from '../../lib/args.ts';
import type { ParsedArgs } from '../../lib/args.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import { readStageMeta } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  PAC_PARTY,
  CAMPAIGN_A,
  categoriesContext,
  categoriesRows,
  directRow,
  giverEntities,
  personCycle,
  writeBuildWorld,
  writeFundingOutput,
} from './__fixtures__/build/zz-build.fixtures.ts';
import { CATEGORIES_STAGE, CATEGORY_OUTPUT } from './build.ts';
import { moneyCategoriesArgs, moneyCategoriesCommand } from './commands.ts';
import type { MoneyCategoriesArgs } from './commands.ts';
import { categoryBulkReportKey, readBulkReport } from './reports.ts';
import type { BulkPassReport } from './stream.ts';

const CYCLES = () => [2024, 2026];

/** Parsed as the command line leaves them: the switches taken out with an empty value. */
function argsOf(argv: readonly string[], switches: readonly string[] = []): ParsedArgs {
  const parsed = parseArgs(['money-categories', ...argv]);
  return {
    ...parsed,
    flags: new Map([...parsed.flags, ...switches.map((name) => [name, ''] as const)]),
  };
}

const ARGS: MoneyCategoriesArgs = {
  increments: false,
  bulk: null,
  build: false,
  check: false,
  draft: null,
  dryRun: false,
};

describe('moneyCategoriesArgs', () => {
  it('reads each mode and the options that go with it', () => {
    expect(moneyCategoriesArgs(argsOf([], ['build']), CYCLES)).toEqual({ ...ARGS, build: true });
    expect(moneyCategoriesArgs(argsOf(['--dry-run'], ['build']), CYCLES)).toEqual({
      ...ARGS,
      build: true,
      dryRun: true,
    });
    expect(
      moneyCategoriesArgs(
        argsOf(['--cycle', '2024'], ['increments', 'bulk', 'if-changed', 'build']),
        CYCLES,
      ),
    ).toEqual({
      ...ARGS,
      increments: true,
      bulk: { ifChanged: true, cycle: 2024 },
      build: true,
    });
    expect(moneyCategoriesArgs(argsOf(['--out', 'x'], ['draft']), CYCLES)).toEqual({
      ...ARGS,
      draft: { out: 'x' },
    });
    expect(moneyCategoriesArgs(argsOf([], ['check']), CYCLES)).toEqual({ ...ARGS, check: true });
  });

  it('refuses every other form', () => {
    const refused: [string[], string[]][] = [
      [[], []],
      [['--dry-run'], []],
      [[], ['if-changed']],
      [['--cycle', '2026'], ['build']],
      [['--cycle', '2018'], ['bulk']],
      [['--cycle', '26'], ['bulk']],
      [['--out', 'x'], ['build']],
      [[], ['draft']],
      [['--out', 'x', '--dry-run'], ['draft']],
      [['--state', 'US'], ['build']],
      [['--body', 'x'], ['build']],
    ];
    for (const [argv, switches] of refused) {
      expect(moneyCategoriesArgs(argsOf(argv, switches), CYCLES), argv.join(' ')).toBeNull();
    }
    const valued = argsOf([], ['build']);
    expect(
      moneyCategoriesArgs({ ...valued, flags: new Map([['build', 'yes']]) }, CYCLES),
    ).toBeNull();
  });
});

describe('money-categories --build', () => {
  it('prints changed=true for new content, then changed=false for the same content', async () => {
    const bucket = createMemoryBucket();
    await writeBuildWorld(bucket);
    const printed: string[] = [];
    const write = (line: string) => printed.push(line);
    const first = categoriesContext(bucket, 'fixture-run-1');
    expect(await moneyCategoriesCommand(first.ctx, { ...ARGS, build: true }, { write })).toBe(0);
    const second = categoriesContext(bucket, 'fixture-run-2');
    expect(await moneyCategoriesCommand(second.ctx, { ...ARGS, build: true }, { write })).toBe(0);
    expect(printed).toEqual(['changed=true\n', 'changed=false\n']);
    const rows = await categoriesRows(bucket, CATEGORY_OUTPUT.breakdowns);
    expect(rows.map((row) => [row['subject_kind'], row['givers'], row['withheld']])).toEqual([
      ['committee', 'individuals', null],
      ['committee', 'individuals', 'few_contributors'],
      ['person', 'committees', null],
      ['person', 'individuals', null],
    ]);
    // A change in the money-build output changes the content.
    await writeFundingOutput(bucket, {
      personCycles: [personCycle({ committees: [CAMPAIGN_A] })],
      receipts: [directRow(PAC_PARTY, CAMPAIGN_A, 1_000)],
      entities: giverEntities(),
      cycles: [2026],
    });
    const third = categoriesContext(bucket, 'fixture-run-3');
    expect(await moneyCategoriesCommand(third.ctx, { ...ARGS, build: true }, { write })).toBe(0);
    expect(printed.at(-1)).toBe('changed=true\n');
  });

  it('a dry run writes nothing', async () => {
    const bucket = createMemoryBucket();
    await writeBuildWorld(bucket);
    const before = bucket.keys();
    const { ctx } = categoriesContext(dryView(bucket));
    const printed: string[] = [];
    expect(
      await moneyCategoriesCommand(
        ctx,
        { ...ARGS, build: true, dryRun: true },
        { write: (line) => printed.push(line) },
      ),
    ).toBe(0);
    expect(bucket.keys()).toEqual(before);
    expect(printed).toEqual(['changed=true\n']);
  });

  it('without money-build output it skips, prints changed=false and keeps the last good output', async () => {
    const bucket = createMemoryBucket();
    await writeBuildWorld(bucket);
    const printed: string[] = [];
    const write = (line: string) => printed.push(line);
    const first = categoriesContext(bucket, 'fixture-run-1');
    expect(await moneyCategoriesCommand(first.ctx, { ...ARGS, build: true }, { write })).toBe(0);
    const meta = await readStageMeta(bucket, CATEGORIES_STAGE, 'US');
    await bucket.delete([bucketKeys.stageMeta('s07-funding', 'US')]);
    const second = categoriesContext(bucket, 'fixture-run-2');
    expect(await moneyCategoriesCommand(second.ctx, { ...ARGS, build: true }, { write })).toBe(0);
    expect(printed).toEqual(['changed=true\n', 'changed=false\n']);
    expect(await readStageMeta(bucket, CATEGORIES_STAGE, 'US')).toEqual(meta);
    expect(
      second.events().filter((line) => line['event'] === 'categories.build_skipped'),
    ).toMatchObject([{ reason: 'input:s07-funding' }]);
  });

  it('a failed blocking check exits 1, prints changed=false and keeps the last good output', async () => {
    const bucket = createMemoryBucket();
    await writeBuildWorld(bucket);
    const printed: string[] = [];
    const write = (line: string) => printed.push(line);
    const first = categoriesContext(bucket, 'fixture-run-1');
    expect(await moneyCategoriesCommand(first.ctx, { ...ARGS, build: true }, { write })).toBe(0);
    const meta = await readStageMeta(bucket, CATEGORIES_STAGE, 'US');
    const files = await loadCategoryFiles();
    const mismatched = { ...files, rules: { ...files.rules, scheme_version: '2027-01' } };
    const second = categoriesContext(bucket, 'fixture-run-2');
    expect(
      await moneyCategoriesCommand(
        second.ctx,
        { ...ARGS, build: true },
        { write, files: mismatched },
      ),
    ).toBe(1);
    expect(printed).toEqual(['changed=true\n', 'changed=false\n']);
    expect(await readStageMeta(bucket, CATEGORIES_STAGE, 'US')).toEqual(meta);
    expect(
      second
        .events()
        .filter((line) => line['event'] === 'stage.failed')
        .map((line) => line['failedChecks']),
    ).toEqual([['scheme_mismatch']]);
  });
});

/** A view of `bucket` whose writes are counted and dropped, as the store's dry run does. */
function dryView(bucket: ReturnType<typeof createMemoryBucket>) {
  const dry = createMemoryBucket({ dryRun: true });
  return {
    ...dry,
    getStream: (key: string) => bucket.getStream(key),
    getBytes: (key: string) => bucket.getBytes(key),
    getJson: <T>(key: string, schema: z.ZodType<T>) => bucket.getJson(key, schema),
    readIndexFile: <T>(key: string, schema: z.ZodType<T>) => bucket.readIndexFile(key, schema),
    list: (prefix: string) => bucket.list(prefix),
    head: (key: string) => bucket.head(key),
  } as DataBucket;
}

describe('money-categories --bulk and the order of the modes', () => {
  function passReport(cycle: number, changed: boolean): BulkPassReport {
    return {
      cycle,
      changed,
      edition: '2026-12-14',
      dryRun: false,
      counts: changed
        ? {
            rows: 12,
            memoSkipped: 1,
            noCommittee: 0,
            excludedRows: 2,
            unknownRows: 1,
            unknownCents: 100,
            keptRows: 9,
            keptCents: 190_000,
          }
        : null,
      committees: 2,
      files: 2,
      classifier: null,
    };
  }

  it('each loaded cycle is passed and a changed pass keeps its counts for the report', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = categoriesContext(bucket);
    const seen: { cycle: number; ifChanged: boolean }[] = [];
    const code = await moneyCategoriesCommand(
      ctx,
      { ...ARGS, bulk: { ifChanged: true, cycle: null } },
      {
        cycles: [2024, 2026],
        bulkPass: (_ctx, opts) => {
          seen.push({ cycle: opts.cycle, ifChanged: opts.ifChanged });
          return Promise.resolve(passReport(opts.cycle, opts.cycle === 2026));
        },
      },
    );
    expect(code).toBe(0);
    expect(seen).toEqual([
      { cycle: 2024, ifChanged: true },
      { cycle: 2026, ifChanged: true },
    ]);
    expect(await readBulkReport(bucket, 2024)).toBeNull();
    expect(await readBulkReport(bucket, 2026)).toMatchObject({
      cycle: 2026,
      edition: '2026-12-14',
      kept_rows: 9,
      unknown_rows: 1,
      unknown_cents: 100,
    });
    expect(bucket.keys()).toContain(categoryBulkReportKey(2026));
  });

  it('a failed step is logged with its class, the next steps still run, and the exit is 1', async () => {
    const bucket = createMemoryBucket();
    await writeBuildWorld(bucket);
    const { ctx, events } = categoriesContext(bucket);
    const printed: string[] = [];
    const order: string[] = [];
    const code = await moneyCategoriesCommand(
      ctx,
      { ...ARGS, increments: true, bulk: { ifChanged: false, cycle: 2026 }, build: true },
      {
        write: (line) => printed.push(line),
        increments: () => {
          order.push('increments');
          return Promise.reject(new TypeError('fixture failure'));
        },
        bulkPass: (_ctx, opts) => {
          order.push('bulk');
          return Promise.resolve(passReport(opts.cycle, false));
        },
      },
    );
    expect(code).toBe(1);
    expect(order).toEqual(['increments', 'bulk']);
    expect(printed).toEqual(['changed=true\n']);
    expect(events().filter((line) => line['event'] === 'categories.step_failed')).toMatchObject([
      { step: 'increments', errorClass: 'TypeError' },
    ]);
  });
});

describe('money-categories --check', () => {
  it('exits 1 when a quote is not in the cache and logs only the file, id and reason', async () => {
    const bucket = createMemoryBucket();
    const { ctx, lines } = categoriesContext(bucket);
    expect(await moneyCategoriesCommand(ctx, { ...ARGS, check: true })).toBe(1);
    const failures = lines
      .map((line) => line.parsed)
      .filter((line) => line['event'] === 'categories.check_failed');
    expect(failures.length).toBeGreaterThan(0);
    for (const failure of failures) {
      expect(Object.keys(failure).filter((key) => key === 'quote')).toEqual([]);
      expect(failure['reason']).toBe('not_stored');
    }
    // No request and no write: the check reads the bucket only.
    expect(bucket.keys()).toEqual([]);
  });
});

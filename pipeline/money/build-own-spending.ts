// The own-spending part of `money-build` (PIPE-money-own-spending, D-942 O-O): its four files in
// the `s07-funding` output, and `money-build --own-spending-only`, which rebuilds them alone and
// copies every other file of the last good output unchanged (the daily run of D-945).
import { BMoneySpendingLineSchema, BMoneySpendingPayeeSchema } from '@citizenrun/shared/kinds';
import { BFinanceFilerLinkSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readStageMeta, readStageRows, stageFileObjectName } from '../lib/runner.ts';
import type { RunContext, StageOutput, StageResult } from '../lib/runner.ts';
import {
  BULK_STAGE,
  CORE_BULK_DATASETS,
  FUNDING_STAGE,
  MONEY_SCOPE,
  stageFile,
} from './build-inputs.ts';
import { bulkFileName } from './bulk.ts';
import { writeStageRows } from './inputs.ts';
import {
  OwnSpendingReportSchema,
  SPENDING_LINES_FILE,
  SPENDING_PAYEES_FILE,
  SPENDING_QUEUE_FILE,
  SPENDING_REPORT_FILE,
  SpendingQueueSchema,
  runOwnSpending,
} from './own-spending.ts';
import type { OwnSpendingBuild } from './own-spending.ts';

/** The files of the funding output the own-spending step writes. */
export const OWN_SPENDING_FILES: readonly string[] = [
  SPENDING_LINES_FILE,
  SPENDING_PAYEES_FILE,
  SPENDING_QUEUE_FILE,
  SPENDING_REPORT_FILE,
];

/** Writes the lines, payees, agreement queue and report into the funding output. */
export async function writeOwnSpending(
  out: StageOutput,
  build: OwnSpendingBuild,
): Promise<{ name: string; rows: number; sha256: string }[]> {
  return [
    await writeStageRows(out, SPENDING_LINES_FILE, BMoneySpendingLineSchema, build.lines),
    await writeStageRows(out, SPENDING_PAYEES_FILE, BMoneySpendingPayeeSchema, build.payees),
    await writeStageRows(out, SPENDING_QUEUE_FILE, SpendingQueueSchema, [build.queue]),
    await writeStageRows(out, SPENDING_REPORT_FILE, OwnSpendingReportSchema, [build.report]),
  ];
}

const LooseRowSchema = z.record(z.string(), z.unknown());

/** The datasets of the oppexp and committee summary parses the step read, from the bulk output. */
async function ownSpendingDatasets(ctx: RunContext): Promise<StageResult['datasets']> {
  const meta = await readStageMeta(ctx.bucket, BULK_STAGE, MONEY_SCOPE);
  return Object.fromEntries(
    Object.entries(meta?.datasets ?? {}).filter(
      ([key]) => key.startsWith('fec-oppexp@') || key.startsWith('fec-committee-summary@'),
    ),
  );
}

/**
 * `money-build --own-spending-only`: the last good funding output with its own-spending files
 * rebuilt from the newest bulk and raw outputs through its finance links, and every other file
 * copied as it was. With no complete output to start from, the blocking `input:s07-funding` check
 * fails and nothing is written.
 */
export async function ownSpendingOnlyBuild(
  ctx: RunContext,
  out: StageOutput,
  cycles: readonly number[],
  currentCycle?: number,
): Promise<StageResult> {
  const previous = await readStageMeta(ctx.bucket, FUNDING_STAGE, MONEY_SCOPE);
  const links = await stageFile(ctx, FUNDING_STAGE, 'finance_filer_links', BFinanceFilerLinkSchema);
  if (previous === null || links === null) {
    return {
      files: [],
      checks: [
        {
          name: `input:${FUNDING_STAGE}`,
          passed: false,
          detail: 'no complete funding output to rebuild the own spending of',
        },
      ],
      datasets: {},
    };
  }
  const bulkMeta = await readStageMeta(ctx.bucket, BULK_STAGE, MONEY_SCOPE);
  const bulkNames = new Set((bulkMeta?.files ?? []).map((file) => file.name));
  const hasCompleteCore = (cycle: number): boolean =>
    CORE_BULK_DATASETS.every((dataset) => bulkNames.has(bulkFileName(dataset, cycle)));
  const activeCycles =
    currentCycle === undefined
      ? cycles
      : cycles.filter((cycle) => cycle <= currentCycle || hasCompleteCore(cycle));
  const linkCycles = new Set(links.map((link) => link.cycle));
  const emptyCycles =
    currentCycle === undefined
      ? new Set<number>()
      : new Set(
          activeCycles.filter(
            (cycle) => cycle === currentCycle && !hasCompleteCore(cycle) && !linkCycles.has(cycle),
          ),
        );
  const own = await runOwnSpending(ctx, {
    links,
    cycles: activeCycles,
    mode: 'own_spending_only',
    emptyCycles,
  });
  const files: StageResult['files'][number][] = [];
  for (const file of previous.files) {
    if (OWN_SPENDING_FILES.includes(file.name)) continue;
    if (file.name.endsWith('.json')) {
      if (out.writeJson === undefined) {
        throw new Error('the stage writer writes no JSON file');
      }
      const bytes = await ctx.bucket.getBytes(
        bucketKeys.stageOut(FUNDING_STAGE, MONEY_SCOPE, stageFileObjectName(file.name)),
      );
      if (bytes === null) {
        throw new Error(`the funding output lacks ${file.name}`);
      }
      const value: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
      files.push(await out.writeJson(file.name, value, z.unknown()));
      continue;
    }
    files.push(
      await out.writeRows(
        file.name,
        readStageRows(ctx.bucket, FUNDING_STAGE, MONEY_SCOPE, file.name, LooseRowSchema, previous),
      ),
    );
  }
  for (const file of await writeOwnSpending(out, own.build)) {
    files.push(file);
  }
  return {
    files,
    checks: [
      ...previous.checks.filter((check) => !check.name.startsWith('own_spending:')),
      ...own.checks,
    ],
    datasets: { ...previous.datasets, ...(await ownSpendingDatasets(ctx)) },
  };
}

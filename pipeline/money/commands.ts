// The money commands of `pnpm pipeline` that produce stage outputs: each runs its stage
// with the runner's semantics and returns the command's exit code. `money-raw` composes the read
// list from the conduit tests, the quarterly conduit list, the dispute filings and, from 15, the
// topic-listed committees whose line 23 status is not `complete` (PIPE-money-topics step 6).
import { performance } from 'node:perf_hooks';
import { bucketKeys } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import { runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  CONDUITS_STAGE,
  MissingInput,
  electionsInCycleOf,
  indexLinks,
  loadConduitState,
  loadDisputeFilings,
  loadFilingsLog,
  loadLinkOutputs,
  personOffices,
  requiredFile,
  requiredMeta,
  stageFile,
  BULK_STAGE,
  RAW_STAGE_ID,
} from './build-inputs.ts';
import { moneyBuildExitCode, runMoneyBuild } from './build.ts';
import { bulkFileName, moneyBulkExitCode, runMoneyBulk } from './bulk.ts';
import {
  conduitFiles,
  excludedFromConduits,
  makeMoneyConduitsStage,
  moneyConduitsStage,
  platformCommittees,
  readList,
  weeklyConduitTests,
} from './conduits.ts';
import {
  loadCurrentOfficeholders,
  loadFederalElections,
  loadFederalFilings,
  loadFederalOffices,
} from './inputs.ts';
import { federalCycles, filedCandidatesOf, moneyLinksStage } from './links.ts';
import { firstDueDate } from './due-dates.ts';
import { cycleOfDate } from './period.ts';
import { readRawForCommittees, stopOnSigterm } from './raw.ts';
import type { RawReadInputs } from './raw.ts';
import { hasReportCoveringCycle, line23FromBulk } from './status.ts';
import type { Line23Status } from './status.ts';
import { loadTopicFiles } from './topics-run.ts';
import type { TopicDecision } from './topics.ts';
import {
  CmRowSchema,
  CommitteeSummaryRowSchema,
  CommitteeTxnRowSchema,
  DisputeFilingsStateSchema,
  LinkQueueItemSchema,
  RawCheckLineSchema,
} from './types.ts';
import type {
  CmRow,
  CommitteeSummaryRow,
  CommitteeTxnRow,
  ConduitBasis,
  DisputeFilingsState,
  FilingLogEntry,
} from './types.ts';

const SCOPE = 'US';
const CODED_TYPES: ReadonlySet<string> = new Set(['24K', '24Z']);
/** `CMTE_FILING_FREQ` of a terminated or administratively terminated committee. */
const TERMINATED: ReadonlySet<string> = new Set(['T', 'A']);

/** One committee and cycle of `money-raw`'s read list. */
export type ReadListEntry = {
  committeeId: string;
  cycle: number;
  basis: ConduitBasis[];
  topicListed: boolean;
};

function inputMissing(ctx: RunContext, error: MissingInput): number {
  ctx.log.error('money.input_missing', { stage: error.stage, detail: error.detail });
  return 1;
}

/** `money-bulk [--datasets <id,id>] [--cycle <yyyy>]` (PIPE-money-bulk). */
export async function moneyBulkCommand(
  ctx: RunContext,
  args: { datasets: string[] | null; cycle: number | null },
): Promise<number> {
  const result = await runMoneyBulk(ctx, { datasets: args.datasets, cycle: args.cycle });
  return moneyBulkExitCode(result);
}

/** `money-links` (PIPE-money-links). */
export async function moneyLinksCommand(ctx: RunContext): Promise<number> {
  const run = await runStage(moneyLinksStage, ctx, [SCOPE], { dryRun: ctx.bucket.dryRun });
  return run.exitCode;
}

/** `money-conduits [--force]` (PIPE-money-conduits). */
export async function moneyConduitsCommand(
  ctx: RunContext,
  opts: { force?: boolean } = {},
): Promise<number> {
  const stage = opts.force === true ? makeMoneyConduitsStage({ force: true }) : moneyConduitsStage;
  const run = await runStage(stage, ctx, [SCOPE], { dryRun: ctx.bucket.dryRun });
  return run.exitCode;
}

/** The read list of `money-raw`: the weekly tests, the quarterly list, then the dispute filings. */
export function composeSelection(input: {
  quarterly: Parameters<typeof readList>[0];
  weekly: Parameters<typeof readList>[1];
  disputes: DisputeFilingsState;
  loadedCycles: readonly number[];
}): ReadListEntry[] {
  const selection: ReadListEntry[] = readList(input.quarterly, input.weekly).map((entry) => ({
    ...entry,
    topicListed: false,
  }));
  const have = new Set(selection.map((entry) => `${entry.committeeId}|${String(entry.cycle)}`));
  for (const entry of input.disputes.entries) {
    const key = `${entry.committeeId}|${String(entry.cycle)}`;
    if (input.loadedCycles.includes(entry.cycle) && !have.has(key)) {
      have.add(key);
      selection.push({
        committeeId: entry.committeeId,
        cycle: entry.cycle,
        basis: [],
        topicListed: false,
      });
    }
  }
  return selection.sort((a, b) =>
    a.committeeId < b.committeeId ? -1 : a.committeeId > b.committeeId ? 1 : a.cycle - b.cycle,
  );
}

/** Every committee id with a `listed` decision in any issue's topic file. */
export function topicListedCommittees(
  decisions: ReadonlyMap<string, readonly TopicDecision[]>,
): Set<string> {
  const out = new Set<string>();
  for (const entries of decisions.values()) {
    for (const d of entries) {
      if (d.status === 'listed' && d.entity.startsWith('fec:')) {
        out.add(d.entity.slice(4));
      }
    }
  }
  return out;
}

/**
 * A committee's line 23 status from the bulk rows, with the inputs the conduit tests read: its
 * own non-memo 24K and 24Z rows in `oth` against the summary's line 23 (PIPE-money-status).
 */
export function bulkLine23Status(input: {
  committeeId: string;
  cycle: number;
  cm: CmRow | undefined;
  summary: CommitteeSummaryRow | undefined;
  txns: readonly CommitteeTxnRow[];
  log: readonly FilingLogEntry[];
  today: string;
}): Line23Status {
  const coded = input.txns.filter(
    (row) =>
      row.committeeId === input.committeeId &&
      row.cycle === input.cycle &&
      row.source === 'oth' &&
      !row.memo &&
      CODED_TYPES.has(row.transactionType),
  );
  return line23FromBulk({
    summaryCents: input.summary?.line23Cents ?? null,
    codedCents: coded.reduce((sum, row) => sum + row.amountCents, 0),
    codedRows: coded.length,
    hasReportCoveringCycle: hasReportCoveringCycle(
      input.committeeId,
      input.cycle,
      input.summary,
      input.log,
    ),
    firstDue: firstDueDate(input.cycle, {
      type: input.cm?.type ?? null,
      filingFrequency: input.cm?.filingFrequency ?? null,
    }),
    today: input.today,
    terminated: TERMINATED.has(input.cm?.filingFrequency ?? ''),
  });
}

/**
 * PIPE-money-raw rule 1 from 15: each committee with a `listed` topic decision joins the read list
 * for every loaded cycle whose line 23 status is not `complete`, or marks the conduit's entry for
 * that cycle. A committee that is only queued never joins.
 */
export function withTopicListed(
  selection: readonly ReadListEntry[],
  input: {
    listed: ReadonlySet<string>;
    cycles: readonly number[];
    statusOf: (committeeId: string, cycle: number) => Line23Status;
  },
): ReadListEntry[] {
  const out = selection.map((entry) => ({ ...entry, basis: [...entry.basis] }));
  const at = new Map(out.map((entry, i) => [`${entry.committeeId}|${String(entry.cycle)}`, i]));
  for (const committeeId of [...input.listed].sort()) {
    for (const cycle of input.cycles) {
      if (input.statusOf(committeeId, cycle) === 'complete') {
        continue;
      }
      const i = at.get(`${committeeId}|${String(cycle)}`);
      const entry = i === undefined ? undefined : out[i];
      if (entry !== undefined) {
        entry.topicListed = true;
      } else {
        at.set(`${committeeId}|${String(cycle)}`, out.length);
        out.push({ committeeId, cycle, basis: [], topicListed: true });
      }
    }
  }
  return out.sort((a, b) =>
    a.committeeId < b.committeeId ? -1 : a.committeeId > b.committeeId ? 1 : a.cycle - b.cycle,
  );
}

/**
 * The dispute filings left once the raw output lists their file numbers: an entry is removed when
 * its committee's checks line of its cycle names the file number.
 */
export function remainingDisputeFilings(
  state: DisputeFilingsState,
  listed: ReadonlyMap<string, ReadonlySet<number>>,
): DisputeFilingsState {
  return {
    version: 1,
    entries: state.entries.filter(
      (entry) =>
        !(
          listed.get(`${String(entry.cycle)}|${entry.committeeId}`)?.has(entry.fileNumber) ?? false
        ),
    ),
  };
}

/**
 * `money-raw [--committee <id>] [--backfill]` (PIPE-money-raw). A backfill answers SIGTERM by
 * stopping as at its time limit and writing its output and place (rule 13).
 */
export async function moneyRawCommand(
  ctx: RunContext,
  args: { committee: string | null; backfill: boolean },
): Promise<number> {
  const term = args.backfill ? stopOnSigterm(ctx.log) : null;
  try {
    return await moneyRaw(ctx, args, term?.signal);
  } finally {
    term?.dispose();
  }
}

async function moneyRaw(
  ctx: RunContext,
  args: { committee: string | null; backfill: boolean },
  signal: AbortSignal | undefined,
): Promise<number> {
  const files = loadFundingFiles(repoRoot());
  const configuredCycles = federalCycles(files).sort((a, b) => a - b);
  const currentCycle = cycleOfDate(ctx.today);
  const cycles: number[] = [];
  const platforms = platformCommittees(files);
  const cmRows: CmRow[] = [];
  const txns: CommitteeTxnRow[] = [];
  const summaries = new Map<number, Map<string, CommitteeSummaryRow>>();
  const bulkFileNumbers = new Map<string, Set<number>>();
  const keep = (row: CommitteeTxnRow): boolean => {
    let set = bulkFileNumbers.get(row.committeeId);
    if (set === undefined) {
      set = new Set();
      bulkFileNumbers.set(row.committeeId, set);
    }
    set.add(row.fileNumber);
    // The weekly tests read the earmark rows and the coded 24K and 24Z rows only.
    return !row.memo && (row.earmark || CODED_TYPES.has(row.transactionType));
  };
  let links;
  try {
    const bulkMeta = await requiredMeta(ctx, BULK_STAGE);
    const bulkNames = new Set(bulkMeta.files.map((file) => file.name));
    const requiredDatasets = ['fec-cm', 'fec-pas2', 'fec-oth', 'fec-committee-summary'] as const;
    const hasAll = (cycle: number): boolean =>
      requiredDatasets.every((dataset) => bulkNames.has(bulkFileName(dataset, cycle)));
    // A bulk file holds hundreds of thousands of kept rows; spreading them as call arguments
    // overflows the stack, so they are appended one by one.
    for (const cycle of configuredCycles) {
      if (cycle > currentCycle && !hasAll(cycle)) {
        continue;
      }
      cycles.push(cycle);
      if (cycle === currentCycle && !hasAll(cycle)) {
        summaries.set(cycle, new Map());
        continue;
      }
      for (const row of await requiredFile(
        ctx,
        BULK_STAGE,
        bulkFileName('fec-cm', cycle),
        CmRowSchema,
      )) {
        cmRows.push(row);
      }
      for (const dataset of ['fec-pas2', 'fec-oth'] as const) {
        for (const row of await requiredFile(
          ctx,
          BULK_STAGE,
          bulkFileName(dataset, cycle),
          CommitteeTxnRowSchema,
          keep,
        )) {
          txns.push(row);
        }
      }
      const rows = await requiredFile(
        ctx,
        BULK_STAGE,
        bulkFileName('fec-committee-summary', cycle),
        CommitteeSummaryRowSchema,
      );
      summaries.set(cycle, new Map(rows.map((row) => [row.committeeId, row] as const)));
    }
    links = await loadLinkOutputs(ctx);
  } catch (error) {
    if (error instanceof MissingInput) {
      return inputMissing(ctx, error);
    }
    throw error;
  }

  const weekly = [];
  for (const cycle of cycles) {
    const candidates = new Set(
      (
        (await stageFile(
          ctx,
          CONDUITS_STAGE,
          conduitFiles(cycle).platformCandidates,
          LinkQueueItemSchema,
        )) ?? []
      ).map((item) => item.committeeId ?? ''),
    );
    for (const test of weeklyConduitTests({
      cycle,
      txns: txns.filter((row) => row.cycle === cycle),
      summaries: summaries.get(cycle) ?? new Map(),
      excluded: excludedFromConduits(
        cmRows.filter((row) => row.cycle === cycle),
        platforms,
        candidates,
      ),
    })) {
      weekly.push(test);
    }
  }
  const disputes = await loadDisputeFilings(ctx);
  const filingsLog = await loadFilingsLog(ctx);
  const cmByKey = new Map(cmRows.map((row) => [`${String(row.cycle)}|${row.committeeId}`, row]));
  const listed = topicListedCommittees(loadTopicFiles(repoRoot()).decisions);
  const selection = withTopicListed(
    composeSelection({
      quarterly: await loadConduitState(ctx),
      weekly,
      disputes,
      loadedCycles: cycles,
    }),
    {
      listed,
      cycles,
      statusOf: (committeeId, cycle) =>
        bulkLine23Status({
          committeeId,
          cycle,
          cm: cmByKey.get(`${String(cycle)}|${committeeId}`),
          summary: summaries.get(cycle)?.get(committeeId),
          txns,
          log: filingsLog.filter((entry) => entry.committeeId === committeeId),
          today: ctx.today,
        }),
    },
  );

  const idx = indexLinks(links.links);
  const offices = await loadFederalOffices(ctx);
  const elections = await loadFederalElections(ctx, offices);
  const holders = await loadCurrentOfficeholders(ctx, offices);
  const filed = filedCandidatesOf(await loadFederalFilings(ctx, offices), elections);
  const recipientNames = new Map<string, string>();
  for (const row of [...cmRows].sort((a, b) => b.cycle - a.cycle)) {
    if (!recipientNames.has(row.committeeId)) {
      recipientNames.set(row.committeeId, row.name);
    }
  }
  const inputs: RawReadInputs = {
    selection,
    loadedCycles: cycles,
    bulkFileNumbers: new Map(
      [...bulkFileNumbers].map(([id, set]) => [id, [...set].sort((a, b) => a - b)] as const),
    ),
    filingsLog,
    recipientNames,
    recipientLinks: (recipient, cycle) => {
      const kind = idx.recipientKind(recipient, cycle);
      return kind === null ? null : { recipientKind: kind };
    },
    electionsInCycle: electionsInCycleOf(idx, personOffices(holders, filed), elections),
    tolerances: files.tolerances,
  };
  ctx.log.info('money.raw_selection', {
    committees: new Set(selection.map((entry) => entry.committeeId)).size,
    disputes: disputes.entries.length,
    topicListed: new Set(
      selection.filter((entry) => entry.topicListed).map((entry) => entry.committeeId),
    ).size,
  });
  await readRawForCommittees(ctx, inputs, {
    committee: args.committee,
    backfill: args.backfill,
    // From the start of the process, which the workflow's limits count from too.
    elapsedMs: () => performance.now(),
    ...(signal === undefined ? {} : { signal }),
  });

  // An entry of the dispute filings is done once the committee's raw output lists its file number.
  if (disputes.entries.length > 0 && !ctx.bucket.dryRun) {
    const listed = new Map<string, Set<number>>();
    for (const cycle of cycles) {
      for (const line of (await stageFile(
        ctx,
        RAW_STAGE_ID,
        `checks_${String(cycle)}`,
        RawCheckLineSchema,
      )) ?? []) {
        listed.set(`${String(line.cycle)}|${line.committeeId}`, new Set(line.fileNumbers));
      }
    }
    const left = remainingDisputeFilings(disputes, listed);
    if (left.entries.length !== disputes.entries.length) {
      await ctx.bucket.putJson(
        bucketKeys.fundingStateKey('dispute-filings.json'),
        left,
        DisputeFilingsStateSchema,
      );
    }
  }
  return 0;
}

/** `money-build [--spending-only]` (PIPE-money, stage `s07-funding`). */
export async function moneyBuildCommand(
  ctx: RunContext,
  args: { spendingOnly: boolean },
): Promise<number> {
  const result = await runMoneyBuild(ctx, { spendingOnly: args.spendingOnly });
  return moneyBuildExitCode(result);
}

// PIPE-money-conduits: the committees that pass on individuals' earmarked contributions, and the
// committees `money-raw` reads. Rule 1 comes from the quarterly `indiv` stream (15E rows naming a
// conduit, 24T and 24I rows a conduit files); rules 2 and 3 from the weekly bulk rows (earmark
// wording, and coded rows short of the summary's line 23). Platforms, party committees and
// candidate committees are never conduits. Every threshold here is a constant applied to every
// committee alike (INV-76). The stream also totals the rows covered campaigns
// coded to a listed platform, less the conduits' own earmark rows (PIPE-money-platforms), and the
// stage writes those totals and the campaigns it read beside the other files of each cycle.
import { IsoInstantSchema } from '@citizenrun/shared';
import {
  BDonorEntitySchema,
  BFinanceFilerLinkSchema,
  CycleSchema,
  FecCommitteeIdSchema,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files.ts';
import type { FundingFiles } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { streamIndiv } from '../sources/fec/indiv-stream.ts';
import type { IndivStreamResult } from '../sources/fec/indiv-stream.ts';
import { CORE_BULK_DATASETS } from './build-inputs.ts';
import { MONEY_BULK_STAGE, bulkFileName } from './bulk.ts';
import { writeStageRows } from './inputs.ts';
import { MONEY_LINKS_STAGE, completeStageRows, federalCycles, readBulkRows } from './links.ts';
import { cycleOfDate } from './period.ts';
import {
  PlatformCampaignsSchema,
  PlatformTotalSchema,
  countOrUnder5,
  finishPlatformTotals,
  loadConduitEarmarks,
  platformFiles,
} from './platforms.ts';
import type { PlatformTotal } from './platforms.ts';
import {
  CmRowSchema,
  ConduitBasisSchema,
  ConduitRecordSchema,
  LinkQueueItemSchema,
} from './types.ts';
import type {
  CmRow,
  CommitteeSummaryRow,
  CommitteeTxnRow,
  ConduitBasis,
  ConduitRecord,
  LinkQueueItem,
} from './types.ts';
import { appendAll } from '../lib/arrays.ts';

export const MONEY_CONDUITS_STAGE = 's07-money-conduits' as const;
const SCOPE = 'US';

/** A rule-1 conduit is read when it passed on $1,000.00 or more to a covered person's committee. */
export const READ_FLOOR_CENTS = 100_000;
/** Rule 3: coded rows short of line 23 by $50,000.00 or more and by half or more. */
export const GAP_FLOOR_CENTS = 5_000_000;
/** A committee forwarding to this many recipient committees in a cycle is a platform candidate. */
export const PLATFORM_RECIPIENTS = 1_000;

/** Party committees (X, Y, Z) and candidate committees (H, S, P) are never conduits. */
const NEVER_CONDUIT_TYPES: ReadonlySet<string> = new Set(['X', 'Y', 'Z', 'H', 'S', 'P']);
const SUPER_PAC_TYPES: ReadonlySet<string> = new Set(['O', 'V', 'W']);
const CODED_TYPES: ReadonlySet<string> = new Set(['24K', '24Z']);
const BASIS_ORDER: readonly ConduitBasis[] = ConduitBasisSchema.options;

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function orderBases(bases: Iterable<ConduitBasis>): ConduitBasis[] {
  const set = new Set(bases);
  return BASIS_ORDER.filter((basis) => set.has(basis));
}

// ---------------------------------------------------------------------------------------------
// The tests

/** The committees that are never conduits: listed platforms, the stream's platform candidates, and party and candidate committees. */
export function excludedFromConduits(
  cm: readonly CmRow[],
  platforms: ReadonlySet<string>,
  candidates: ReadonlySet<string>,
): Set<string> {
  const out = new Set<string>([...platforms, ...candidates]);
  for (const row of cm) {
    if (row.type !== null && NEVER_CONDUIT_TYPES.has(row.type)) {
      out.add(row.committeeId);
    }
  }
  return out;
}

/**
 * Rule 1, from the quarterly stream: `recipient_15e` for a committee recipients name as conduit on
 * 15E rows, `conduit_24t_24i` for one that files 24T or 24I rows. `recipientSideCents` is the sum
 * of the 15E pairs naming it whose recipient is a covered person's committee, and `read` is true
 * from $1,000.00. The 24T and 24I side is never added to it: the two sides of one earmark would
 * count it twice.
 */
export function conduitsFromStream(
  stream: IndivStreamResult,
  cycle: number,
  excluded: ReadonlySet<string>,
  coveredCommittees: ReadonlySet<string>,
): ConduitRecord[] {
  const found = new Map<string, { bases: Set<ConduitBasis>; covered: number | null }>();
  const entry = (committeeId: string) => {
    let value = found.get(committeeId);
    if (value === undefined) {
      value = { bases: new Set(), covered: null };
      found.set(committeeId, value);
    }
    return value;
  };
  for (const pair of stream.pairs15e) {
    if (excluded.has(pair.conduit)) {
      continue;
    }
    const value = entry(pair.conduit);
    value.bases.add('recipient_15e');
    value.covered = (value.covered ?? 0) + (coveredCommittees.has(pair.recipient) ? pair.cents : 0);
  }
  for (const pair of stream.pairs24) {
    if (!excluded.has(pair.conduit)) {
      entry(pair.conduit).bases.add('conduit_24t_24i');
    }
  }
  return [...found]
    .sort(([a], [b]) => byText(a, b))
    .map(([committeeId, value]) => ({
      committeeId,
      cycle,
      basis: orderBases(value.bases),
      recipientSideCents: value.covered,
      read: value.covered !== null && value.covered >= READ_FLOOR_CENTS,
    }));
}

/** Rule 3's test: the summary's line 23 less the coded rows is $50,000.00 or more and half or more of line 23. */
export function line23GapPasses(summaryCents: number, codedCents: number): boolean {
  const gap = summaryCents - codedCents;
  return gap >= GAP_FLOOR_CENTS && gap * 2 >= summaryCents;
}

/**
 * Rules 2 and 3, from the weekly bulk rows of one cycle: `bulk_earmark_text` for a giver with a
 * non-memo `pas2` or `oth` row whose memo passed the earmark test, and `line23_gap` for a giver
 * whose own non-memo 24K and 24Z rows in `oth` fall short of its summary line 23 (rule 3's test).
 * Both are always read. `summaries` holds the cycle's committee summaries by committee id.
 */
export function weeklyConduitTests(input: {
  cycle: number;
  txns: readonly CommitteeTxnRow[];
  summaries: ReadonlyMap<string, CommitteeSummaryRow>;
  excluded: ReadonlySet<string>;
}): ConduitRecord[] {
  const bases = new Map<string, Set<ConduitBasis>>();
  const add = (committeeId: string, basis: ConduitBasis): void => {
    let set = bases.get(committeeId);
    if (set === undefined) {
      set = new Set();
      bases.set(committeeId, set);
    }
    set.add(basis);
  };
  const coded = new Map<string, number>();
  for (const txn of input.txns) {
    if (txn.cycle !== input.cycle || txn.memo || input.excluded.has(txn.committeeId)) {
      continue;
    }
    if (txn.earmark) {
      add(txn.committeeId, 'bulk_earmark_text');
    }
    if (txn.source === 'oth' && CODED_TYPES.has(txn.transactionType)) {
      coded.set(txn.committeeId, (coded.get(txn.committeeId) ?? 0) + txn.amountCents);
    }
  }
  for (const [committeeId, summary] of input.summaries) {
    if (
      summary.cycle === input.cycle &&
      summary.line23Cents !== null &&
      !input.excluded.has(committeeId) &&
      line23GapPasses(summary.line23Cents, coded.get(committeeId) ?? 0)
    ) {
      add(committeeId, 'line23_gap');
    }
  }
  return [...bases]
    .sort(([a], [b]) => byText(a, b))
    .map(([committeeId, set]) => ({
      committeeId,
      cycle: input.cycle,
      basis: orderBases(set),
      recipientSideCents: null,
      read: true,
    }));
}

/** Both lists merged by committee and cycle, their bases united; only the entries read. */
export function readList(
  quarterly: readonly ConduitRecord[],
  weekly: readonly ConduitRecord[],
): { committeeId: string; cycle: number; basis: ConduitBasis[] }[] {
  const merged = new Map<
    string,
    { committeeId: string; cycle: number; bases: Set<ConduitBasis>; read: boolean }
  >();
  for (const record of [...quarterly, ...weekly]) {
    const key = `${record.committeeId}|${String(record.cycle)}`;
    let value = merged.get(key);
    if (value === undefined) {
      value = {
        committeeId: record.committeeId,
        cycle: record.cycle,
        bases: new Set(),
        read: false,
      };
      merged.set(key, value);
    }
    for (const basis of record.basis) {
      value.bases.add(basis);
    }
    value.read ||= record.read;
  }
  return [...merged.values()]
    .filter((value) => value.read)
    .sort((a, b) => byText(a.committeeId, b.committeeId) || a.cycle - b.cycle)
    .map((value) => ({
      committeeId: value.committeeId,
      cycle: value.cycle,
      basis: orderBases(value.bases),
    }));
}

/** A committee forwarding to 1,000 or more recipient committees in the cycle and not yet in `platforms.yaml`, for the owner. */
export function platformCandidates(
  stream: IndivStreamResult,
  cycle: number,
  platforms: ReadonlySet<string>,
): LinkQueueItem[] {
  return stream.recipientCounts
    .filter((count) => count.recipients >= PLATFORM_RECIPIENTS && !platforms.has(count.conduit))
    .map((count) => ({
      kind: 'platform_candidate',
      personKey: null,
      cycle,
      candidateId: null,
      committeeId: count.conduit,
      evidence: { recipients: count.recipients },
    }));
}

// ---------------------------------------------------------------------------------------------
// Stage output files: pairs, sums, counts and flags only

const Cents = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const Rows = z.int().min(0);
/** A count of individuals' contributions in the report: the number from five, else `under_5`. */
const RowsOrUnder5 = z.union([z.int().min(5), z.literal('under_5')]);

export const Pair15eRowSchema = z.strictObject({
  recipient: FecCommitteeIdSchema,
  conduit: FecCommitteeIdSchema,
  cents: Cents,
  rows: Rows,
});
export const Pair24RowSchema = z.strictObject({
  conduit: FecCommitteeIdSchema,
  recipient: FecCommitteeIdSchema,
  cents: Cents,
  rows: Rows,
});
export const OrgPairRowSchema = z.strictObject({
  recipient: FecCommitteeIdSchema,
  orgName: z.string().min(1).max(300),
  cents: Cents,
});
export const FiveFlagRowSchema = z.strictObject({
  committeeId: FecCommitteeIdSchema,
  fiveOrMore: z.boolean(),
});
export const RecipientCountRowSchema = z.strictObject({
  conduit: FecCommitteeIdSchema,
  recipients: Rows,
});

/** The one-line run report of the `s07-money-conduits` output: counts only. */
export const ConduitRunReportSchema = z.strictObject({
  run_id: z.string().min(1).max(64),
  cycles: z
    .array(
      z.strictObject({
        cycle: CycleSchema,
        lines: Rows,
        memo_skipped: Rows,
        no_15e_conduit_id: Rows,
        conduits: Rows,
        read: Rows,
        platform_candidates: Rows,
        platforms_listed: Rows,
        platform_rows_seen: RowsOrUnder5,
        matched_rows: RowsOrUnder5,
        remainder_rows: RowsOrUnder5,
        campaigns_pending: Rows,
      }),
    )
    .max(10),
  links_missing: z.boolean(),
  rule_m_missing: z.boolean(),
});
export type ConduitRunReport = z.infer<typeof ConduitRunReportSchema>;

/** `pipeline-state/funding/conduits.json`: the quarterly conduit list `money-raw` reads. */
export const ConduitsStateSchema = z.strictObject({
  version: z.literal(1),
  streamed_at: z.record(z.string().regex(/^\d{4}$/), IsoInstantSchema),
  conduits: z.array(ConduitRecordSchema).max(100_000),
});
export type ConduitsState = z.infer<typeof ConduitsStateSchema>;

/** The stage file names of one cycle. */
export function conduitFiles(cycle: number) {
  const suffix = String(cycle);
  return {
    pairs15e: `pairs_15e_${suffix}`,
    pairs24: `pairs_24_${suffix}`,
    orgPairs: `org_pairs_${suffix}`,
    fiveFlags: `five_flags_${suffix}`,
    recipientCounts: `recipient_counts_${suffix}`,
    platformCandidates: `platform_candidates_${suffix}`,
  } as const;
}

// ---------------------------------------------------------------------------------------------
// Inputs of the stage

const FEC_ENTITY = /^fec:(C\d{8})$/;

/** The committee ids of `platforms.yaml`. */
export function platformCommittees(files: FundingFiles): Set<string> {
  const out = new Set<string>();
  for (const entry of files.platforms) {
    const id = FEC_ENTITY.exec(entry.entity)?.[1];
    if (id !== undefined) {
      out.add(id);
    }
  }
  return out;
}

type LinkRow = z.infer<typeof BFinanceFilerLinkSchema>;

/** The newest `s07-money-links` output's rows; null with none. */
function linkRowsOf(ctx: RunContext): Promise<LinkRow[] | null> {
  return completeStageRows(ctx, MONEY_LINKS_STAGE, 'links', BFinanceFilerLinkSchema);
}

/** Per cycle, the committees of the link rows `keep` accepts. */
function committeesByCycle(
  rows: readonly LinkRow[],
  keep: (row: LinkRow) => boolean,
): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  for (const row of rows) {
    if (row.filer_kind === 'fec_committee' && row.fec_committee_id !== null && keep(row)) {
      let set = out.get(row.cycle);
      if (set === undefined) {
        set = new Set();
        out.set(row.cycle, set);
      }
      set.add(row.fec_committee_id);
    }
  }
  return out;
}

/** The committees P-, A-, D- or J-linked to a covered person; null with no links output. */
function coveredCommitteesOf(rows: readonly LinkRow[] | null): Map<number, Set<string>> | null {
  return rows === null ? null : committeesByCycle(rows, () => true);
}

/** The campaign committees (designation P or A) of covered persons, per cycle (PIPE-money-platforms). */
export function coveredCampaignsOf(rows: readonly LinkRow[] | null): Map<number, Set<string>> {
  return committeesByCycle(
    rows ?? [],
    (row) =>
      row.scope === 'federal' && (row.fec_designation === 'P' || row.fec_designation === 'A'),
  );
}

/** The committees rule M selected in the newest `s07-funding` output; null with none. */
async function ruleMCommittees(ctx: RunContext): Promise<Set<string> | null> {
  const rows = await completeStageRows(ctx, 's07-funding', 'donor_entities', BDonorEntitySchema);
  if (rows === null) {
    return null;
  }
  return new Set(
    rows
      .filter((row) => row.is_major === true && row.fec_committee_id !== null)
      .map((row) => row.fec_committee_id ?? ''),
  );
}

// ---------------------------------------------------------------------------------------------
// The stage

function writeJsonFile<T>(
  opts: StageOptions,
  name: string,
  schema: z.ZodType<T>,
  value: T,
): Promise<{ name: string; rows: number; sha256: string }> {
  if (opts.out.writeJson === undefined) {
    throw new Error('the stage writer writes no JSON file');
  }
  return opts.out.writeJson(name, schema.parse(value), schema);
}

function sortConduits(records: ConduitRecord[]): ConduitRecord[] {
  return records.sort((a, b) => byText(a.committeeId, b.committeeId) || a.cycle - b.cycle);
}

/**
 * `money-conduits` (stage `s07-money-conduits`, scope `US`): for each loaded cycle, streams
 * `indiv<yy>.zip` and writes the pair sums, organisation pairs, five-contributor flags, recipient
 * counts and platform candidates, and `run_report`; then writes
 * `pipeline-state/funding/conduits.json`. Without a `s07-money-links` output no rule-1 conduit is
 * read and the report says `links_missing`.
 */
export async function runMoneyConduits(
  ctx: RunContext,
  opts: StageOptions,
  deps: { files?: FundingFiles } = {},
): Promise<StageResult> {
  const files = deps.files ?? loadFundingFiles(repoRoot());
  const configuredCycles = federalCycles(files).sort((a, b) => a - b);
  if (configuredCycles.length === 0) {
    return {
      files: [],
      checks: [{ name: 'input:scopes', passed: false, detail: 'no federal cycles are loaded' }],
      datasets: {},
    };
  }
  const currentCycle = cycleOfDate(ctx.today);
  const bulkMeta = await readStageMeta(ctx.bucket, MONEY_BULK_STAGE, SCOPE);
  const bulkNames = new Set((bulkMeta?.files ?? []).map((file) => file.name));
  const hasCompleteCore = (cycle: number): boolean =>
    CORE_BULK_DATASETS.every((dataset) => bulkNames.has(bulkFileName(dataset, cycle)));
  const listed = platformCommittees(files);
  const linkRows = await linkRowsOf(ctx);
  const covered = coveredCommitteesOf(linkRows);
  const campaigns = coveredCampaignsOf(linkRows);
  const ruleM = await ruleMCommittees(ctx);
  const cycles: number[] = [];
  const cmByCycle = new Map<number, CmRow[]>();
  for (const cycle of configuredCycles) {
    if (cycle > currentCycle && !hasCompleteCore(cycle)) {
      continue;
    }
    const cm = await readBulkRows(ctx, 'fec-cm', cycle, CmRowSchema);
    if (cm === null) {
      if (cycle === currentCycle && !hasCompleteCore(cycle)) {
        ctx.log.info('money.cycle_bulk_unpublished', { cycle });
        continue;
      }
      return {
        files: [],
        checks: [
          {
            name: 'input:s07-money-bulk',
            passed: false,
            detail: `fec-cm ${String(cycle)} has no complete output`,
          },
        ],
        datasets: {},
      };
    }
    cycles.push(cycle);
    cmByCycle.set(cycle, cm);
  }

  const written: StageResult['files'][number][] = [];
  const conduits: ConduitRecord[] = [];
  const streamedAt: Record<string, string> = {};
  const report: ConduitRunReport = {
    run_id: ctx.runId,
    cycles: [],
    links_missing: covered === null,
    rule_m_missing: ruleM === null,
  };
  for (const cycle of cycles) {
    const cm = cmByCycle.get(cycle) ?? [];
    const superPacIds = new Set(
      cm
        .filter((row) => row.type !== null && SUPER_PAC_TYPES.has(row.type))
        .map((row) => row.committeeId),
    );
    // PIPE-money-platforms: with no listed platform nothing of a platform row is kept.
    const coveredCampaigns =
      listed.size === 0 ? new Set<string>() : (campaigns.get(cycle) ?? new Set<string>());
    const earmarks =
      listed.size === 0 ? null : await loadConduitEarmarks(ctx, { cycle, coveredCampaigns });
    const stream = await streamIndiv(ctx, cycle, {
      superPacIds,
      listedOrRuleMIds: ruleM ?? new Set(),
      ...(earmarks === null
        ? {}
        : { platforms: { platformIds: listed, coveredCampaigns, earmarks } }),
    });
    streamedAt[String(cycle)] = ctx.now.toISOString();
    const platformTotals: PlatformTotal[] =
      earmarks === null
        ? []
        : finishPlatformTotals(stream.platformRows ?? { totals: [] }, cycle, earmarks);
    const platformSums = (stream.platformRows?.totals ?? []).reduce(
      (sum, pair) => ({
        matched: sum.matched + pair.matchedRows,
        remainder: sum.remainder + pair.remainderRows,
      }),
      { matched: 0, remainder: 0 },
    );
    const campaignsPending = earmarks?.pending.size ?? 0;
    // The index lives only for the stream.
    earmarks?.remaining.clear();
    const candidates = platformCandidates(stream, cycle, listed);
    const excluded = excludedFromConduits(
      cm,
      listed,
      new Set(candidates.map((item) => item.committeeId ?? '')),
    );
    const found = conduitsFromStream(
      stream,
      cycle,
      excluded,
      covered?.get(cycle) ?? new Set<string>(),
    );
    appendAll(conduits, found);
    const names = conduitFiles(cycle);
    written.push(
      await writeStageRows(opts.out, names.pairs15e, Pair15eRowSchema, stream.pairs15e),
      await writeStageRows(opts.out, names.pairs24, Pair24RowSchema, stream.pairs24),
      await writeStageRows(opts.out, names.orgPairs, OrgPairRowSchema, stream.orgPairs),
      await writeStageRows(opts.out, names.fiveFlags, FiveFlagRowSchema, stream.fiveOrMore),
      await writeStageRows(
        opts.out,
        names.recipientCounts,
        RecipientCountRowSchema,
        stream.recipientCounts,
      ),
      await writeStageRows(opts.out, names.platformCandidates, LinkQueueItemSchema, candidates),
      await writeStageRows(
        opts.out,
        platformFiles(cycle).totals,
        PlatformTotalSchema,
        platformTotals,
      ),
      await writeJsonFile(opts, platformFiles(cycle).campaigns, PlatformCampaignsSchema, {
        version: 1,
        cycle,
        covered_campaigns: [...coveredCampaigns].sort(byText),
      }),
    );
    report.cycles.push({
      cycle,
      lines: stream.counts.lines,
      memo_skipped: stream.counts.memoSkipped,
      no_15e_conduit_id: stream.counts.no15eConduitId,
      conduits: found.length,
      read: found.filter((record) => record.read).length,
      platform_candidates: candidates.length,
      platforms_listed: listed.size,
      platform_rows_seen: countOrUnder5(platformSums.matched + platformSums.remainder),
      matched_rows: countOrUnder5(platformSums.matched),
      remainder_rows: countOrUnder5(platformSums.remainder),
      campaigns_pending: campaignsPending,
    });
  }
  written.push(await writeStageRows(opts.out, 'run_report', ConduitRunReportSchema, [report]));
  if (!opts.dryRun) {
    await ctx.bucket.putJson(
      bucketKeys.fundingStateKey('conduits.json'),
      { version: 1, streamed_at: streamedAt, conduits: sortConduits(conduits) },
      ConduitsStateSchema,
    );
  }
  ctx.log.info('money.conduits_built', {
    conduits: conduits.length,
    read: conduits.filter((record) => record.read).length,
    linksMissing: covered === null,
  });
  return {
    files: written,
    checks: [
      {
        name: 'links_missing',
        passed: covered !== null,
        detail:
          covered === null ? 'no s07-money-links output: no rule-1 conduit is read' : 'links read',
      },
    ],
    datasets: {},
  };
}

export const moneyConduitsStage: StageModule = Object.freeze({
  id: MONEY_CONDUITS_STAGE,
  milestone: 14,
  blockingChecks: ['input'],
  states: () => Promise.resolve([SCOPE]),
  run: (ctx: RunContext, _state: string, opts: StageOptions) => runMoneyConduits(ctx, opts),
});

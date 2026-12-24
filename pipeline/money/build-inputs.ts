// The inputs `money-raw` and `money-build` share: the newest complete outputs of the earlier money
// stages read through their `_meta.json` (PIPE-runner rule 1), the filings log, the conduit list,
// the dispute filings, and the indexes over the link rows both commands need. Read-only.
import { createHash } from 'node:crypto';
import { BOfficeholderSchema, BResultSchema } from '@citizenrun/shared';
import type { BOfficeholder, BResult } from '@citizenrun/shared';
import {
  BFinanceFilerLinkSchema,
  BMoneyReceiptSchema,
  BMoneyScopeSchema,
} from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { NdjsonLineError, readNdjsonGz } from '../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  stageFileObjectName,
} from '../lib/runner.ts';
import type { RunContext, StageId, StageMeta } from '../lib/runner.ts';
import { EcParsedRowSchema } from '../sources/fec/ec.ts';
import { LobbyistBundleRowSchema } from '../sources/fec/lobbyist-bundle.ts';
import type { LobbyistBundleRow } from '../sources/fec/lobbyist-bundle.ts';
import { bulkFileName, bulkMetaCycles } from './bulk.ts';
import {
  ConduitsStateSchema,
  FiveFlagRowSchema,
  OrgPairRowSchema,
  conduitFiles,
} from './conduits.ts';
import { readStageRows } from './inputs.ts';
import type { FederalOffice } from './inputs.ts';
import { LinkCheckedRowSchema, LinkUnregisteredRowSchema } from './links.ts';
import { cycleEnd, cycleStart } from './period.ts';
import { PlatformCampaignsSchema, PlatformTotalSchema, platformFiles } from './platforms.ts';
import type { PlatformTotal } from './platforms.ts';
import { RawCheckLineSchema } from './types.ts';
import type {
  BFinanceFilerLink,
  BMoneyReceipt,
  CandidateSummaryRow,
  CclRow,
  CmRow,
  CommCostRow,
  CommitteeSummaryRow,
  CommitteeTxnRow,
  ConduitRecord,
  DisputeFilingsState,
  FederalElection,
  FiledCandidate,
  FilingLogEntry,
  IeNoticeRow,
  LinkQueueItem,
  RawCheckLine,
  WebkRow,
} from './types.ts';
import {
  CandidateSummaryRowSchema,
  CclRowSchema,
  CmRowSchema,
  CommCostRowSchema,
  CommitteeSummaryRowSchema,
  CommitteeTxnRowSchema,
  DisputeFilingsStateSchema,
  FilingLogEntrySchema,
  IeNoticeRowSchema,
  LinkQueueItemSchema,
  LobbyistRowSchema,
  WebkRowSchema,
} from './types.ts';
import type { EcInputRow } from './spending.ts';
import { appendAll } from '../lib/arrays.ts';

export const FUNDING_STAGE = 's07-funding' as const;
export const MONEY_SCOPE = 'US';
export const BULK_STAGE = 's07-money-bulk' as const;
export const LINKS_STAGE = 's07-money-links' as const;
export const CONDUITS_STAGE = 's07-money-conduits' as const;
export const RAW_STAGE_ID = 's07-money-raw' as const;

/** A required input with no complete output: the build's blocking check `input:<stage>` fails. */
export class MissingInput extends Error {
  override readonly name = 'MissingInput';
  readonly stage: string;
  readonly detail: string;
  constructor(stage: string, detail: string) {
    super(`${stage}: ${detail}`);
    this.stage = stage;
    this.detail = detail;
  }
}

/**
 * Every row of one file of a stage's newest complete output, optionally filtered while it
 * streams; null with the `money.input_missing` warning when the output lacks the file or a file
 * does not match `_meta.json`.
 */
export async function stageFile<T>(
  ctx: RunContext,
  stage: StageId,
  file: string,
  schema: z.ZodType<T>,
  keep: (row: T) => boolean = () => true,
): Promise<T[] | null> {
  const meta = await readStageMeta(ctx.bucket, stage, MONEY_SCOPE);
  if (meta === null || !meta.files.some((entry) => entry.name === file)) {
    ctx.log.warn('money.input_missing', { stage, scope: MONEY_SCOPE, file });
    return null;
  }
  const rows: T[] = [];
  try {
    for await (const row of readStageRows(ctx, stage, MONEY_SCOPE, file, schema)) {
      if (keep(row)) {
        rows.push(row);
      }
    }
  } catch (error) {
    if (
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError
    ) {
      ctx.log.warn('money.input_missing', { stage, scope: MONEY_SCOPE, file });
      return null;
    }
    throw error;
  }
  return rows;
}

/** As `stageFile`, but a missing file throws `MissingInput`. */
export async function requiredFile<T>(
  ctx: RunContext,
  stage: StageId,
  file: string,
  schema: z.ZodType<T>,
  keep?: (row: T) => boolean,
): Promise<T[]> {
  const rows = await stageFile(ctx, stage, file, schema, keep);
  if (rows === null) {
    throw new MissingInput(stage, `${file} has no complete output`);
  }
  return rows;
}

/** The stage's `_meta.json`, or `MissingInput`. */
export async function requiredMeta(ctx: RunContext, stage: StageId): Promise<StageMeta> {
  const meta = await readStageMeta(ctx.bucket, stage, MONEY_SCOPE);
  if (meta === null) {
    ctx.log.warn('money.input_missing', { stage, scope: MONEY_SCOPE, file: '_meta.json' });
    throw new MissingInput(stage, 'no complete output');
  }
  return meta;
}

/**
 * A JSON file of a stage's newest complete output, checked against its `_meta.json`; null when
 * the output lacks it, its bytes differ, or it does not parse with `schema`.
 */
export async function stageJson<T>(
  ctx: RunContext,
  stage: StageId,
  name: string,
  schema: z.ZodType<T>,
  meta?: StageMeta | null,
): Promise<T | null> {
  const known = meta === undefined ? await readStageMeta(ctx.bucket, stage, MONEY_SCOPE) : meta;
  const entry = known?.files.find((file) => file.name === name);
  if (entry === undefined) {
    return null;
  }
  const bytes = await ctx.bucket.getBytes(
    bucketKeys.stageOut(stage, MONEY_SCOPE, stageFileObjectName(name)),
  );
  if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
    ctx.log.warn('money.input_missing', { stage, scope: MONEY_SCOPE, file: name });
    return null;
  }
  try {
    const parsed = schema.safeParse(JSON.parse(Buffer.from(bytes).toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// The loaded periods

/** The parses a closed period needs in the newest `s07-money-bulk` output to be loaded (PIPE-money "Cycles"). */
export const CORE_BULK_DATASETS = [
  'fec-cm',
  'fec-cn',
  'fec-ccl',
  'fec-pas2',
  'fec-oth',
  'fec-committee-summary',
  'fec-candidate-summary',
] as const;

export type LoadedPeriods = {
  /** The periods this run builds, ascending. */
  readonly cycles: number[];
  /** Each closed period left out, with the core parses its bulk output lacks. */
  readonly leftOut: { cycle: number; missing: string[] }[];
  /** Current period with no published FEC bulk files yet, allowed to build as empty. */
  readonly emptyCycles: ReadonlySet<number>;
};

/**
 * Cycles that already carried published data in the previous `s07-funding` output, so a
 * previously populated current cycle never degrades silently into an empty cycle.
 */
async function previouslyPopulatedCycles(ctx: RunContext): Promise<Set<number>> {
  const out = new Set<number>();
  const meta = await readStageMeta(ctx.bucket, FUNDING_STAGE, MONEY_SCOPE);
  if (meta === null) {
    return out;
  }
  const scopes = await stageFile(ctx, FUNDING_STAGE, 'money_scopes', BMoneyScopeSchema);
  for (const scope of scopes ?? []) {
    if (scope.scope !== 'federal') continue;
    for (const period of scope.periods) {
      if (period.summary_through !== null || period.spending_through !== null) {
        out.add(period.cycle);
      }
    }
  }
  return out;
}

/**
 * The build's periods: every period of `federal.cycles` up to `currentCycle`, leaving out closed
 * periods (`< currentCycle`) whose newest `s07-money-bulk` output lacks a core parse. Future
 * configured periods (`> currentCycle`) with no published bulk files yet are omitted until they
 * become current or published. A brand-new current cycle (`=== currentCycle`) with no published
 * bulk files yet and no prior populated funding output is recorded in `emptyCycles` so it builds
 * cleanly as an empty period; a partially published or previously populated cycle still fails
 * `input:s07-money-bulk` on its missing parses.
 */
export async function loadedPeriods(
  ctx: RunContext,
  scopeCycles: readonly number[],
  currentCycle: number,
): Promise<LoadedPeriods> {
  const meta = await requiredMeta(ctx, BULK_STAGE);
  const names = new Set(meta.files.map((file) => file.name));
  const published = bulkMetaCycles(meta);
  const priorPopulated = await previouslyPopulatedCycles(ctx);
  const cycles: number[] = [];
  const leftOut: { cycle: number; missing: string[] }[] = [];
  const emptyCycles = new Set<number>();
  for (const cycle of [...new Set(scopeCycles)].sort((a, b) => a - b)) {
    if (cycle > currentCycle) {
      if (published.has(cycle)) {
        cycles.push(cycle);
      }
      continue;
    }
    if (cycle === currentCycle) {
      cycles.push(cycle);
      if (!published.has(cycle) && !priorPopulated.has(cycle)) {
        emptyCycles.add(cycle);
      }
      continue;
    }
    const missing = CORE_BULK_DATASETS.filter(
      (dataset) => !names.has(bulkFileName(dataset, cycle)),
    );
    if (missing.length === 0) {
      cycles.push(cycle);
    } else {
      leftOut.push({ cycle, missing: [...missing] });
    }
  }
  return { cycles, leftOut, emptyCycles };
}

/** The `fec-lobbyist-bundle` rows of the newest `s07-money-bulk` output; none when it has none. */
export async function loadLobbyistBundle(ctx: RunContext): Promise<LobbyistBundleRow[]> {
  const meta = await readStageMeta(ctx.bucket, BULK_STAGE, MONEY_SCOPE);
  const name = bulkFileName('fec-lobbyist-bundle', null);
  if (meta === null || !meta.files.some((file) => file.name === name)) {
    return [];
  }
  return (await stageFile(ctx, BULK_STAGE, name, LobbyistBundleRowSchema)) ?? [];
}

// ---------------------------------------------------------------------------------------------
// The platform totals (PIPE-money-platforms "Where the totals go")

export type PlatformInputs = {
  /** The conduits run that wrote the files (its `_meta.json` `finished_at`); null with no output. */
  readonly conduitsOutput: string | null;
  /** Per period with a `platform-campaigns-<cycle>.json`: the campaigns read and the lines. */
  readonly byCycle: ReadonlyMap<number, { covered: ReadonlySet<string>; lines: PlatformTotal[] }>;
};

/**
 * Every `platform_totals_<cycle>` and `platform-campaigns-<cycle>.json` of the newest complete
 * `s07-money-conduits` output for the build's periods. A period whose campaigns file is absent
 * has no entry, and its person cycles keep `[]`.
 */
export async function loadPlatformInputs(
  ctx: RunContext,
  cycles: readonly number[],
): Promise<PlatformInputs> {
  const meta = await readStageMeta(ctx.bucket, CONDUITS_STAGE, MONEY_SCOPE);
  const byCycle = new Map<number, { covered: ReadonlySet<string>; lines: PlatformTotal[] }>();
  if (meta === null) {
    return { conduitsOutput: null, byCycle };
  }
  for (const cycle of cycles) {
    const names = platformFiles(cycle);
    const campaigns = await stageJson(
      ctx,
      CONDUITS_STAGE,
      names.campaigns,
      PlatformCampaignsSchema,
      meta,
    );
    if (campaigns === null || campaigns.cycle !== cycle) {
      continue;
    }
    const listed = meta.files.some((file) => file.name === names.totals);
    const lines = listed
      ? await stageFile(ctx, CONDUITS_STAGE, names.totals, PlatformTotalSchema)
      : [];
    if (lines === null) {
      continue;
    }
    byCycle.set(cycle, {
      covered: new Set(campaigns.covered_campaigns),
      lines: lines.filter((line) => line.cycle === cycle),
    });
  }
  return { conduitsOutput: meta.finished_at, byCycle };
}

// ---------------------------------------------------------------------------------------------
// The bulk rows

/** The transaction types the build reads: direct, refunds, joint fundraising, transfers, spending. */
export const BUILD_TXN_TYPES: ReadonlySet<string> = new Set([
  '24K',
  '24Z',
  '22Z',
  '18G',
  '18J',
  '24G',
  '24E',
  '24A',
  '24F',
  '24N',
]);

export type BulkInputs = {
  readonly cycles: readonly number[];
  /** `${cycle}|${committeeId}`. */
  readonly cm: ReadonlyMap<string, CmRow>;
  readonly cmRows: readonly CmRow[];
  readonly ccl: readonly CclRow[];
  /** The kept `pas2` and `oth` rows of every loaded cycle. */
  readonly txns: readonly CommitteeTxnRow[];
  /** `${cycle}|${committeeId}`. */
  readonly summaries: ReadonlyMap<string, CommitteeSummaryRow>;
  /** `${cycle}|${candidateId}`. */
  readonly candidateSummaries: ReadonlyMap<string, CandidateSummaryRow>;
  /** `${cycle}|${committeeId}`. */
  readonly webk: ReadonlyMap<string, WebkRow>;
  readonly ie: readonly IeNoticeRow[];
  readonly commCosts: readonly CommCostRow[];
  readonly ec: readonly EcInputRow[];
  /** Per cycle: the edition date of each spending file read, or null when one was not read. */
  readonly spendingEditions: ReadonlyMap<number, string | null>;
  /** Committee id → whether the lobbyist file marks it. */
  readonly lobbyist: ReadonlyMap<string, boolean>;
  /** The bulk output's `datasets`, passed on to the manifest. */
  readonly datasets: StageMeta['datasets'];
};

const SPENDING_DATASETS = ['fec-ie', 'fec-comm-costs', 'fec-ec'] as const;

/** `YYYYMMDDTHHMMSSZ` → `YYYY-MM-DD`. */
function editionDate(edition: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})T/.exec(edition);
  return match === null ? null : `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
}

/**
 * The parsed bulk rows of the loaded cycles. `cm`, `ccl`, `pas2`, `oth`, `webk` and both summary
 * files are required for every cycle; the three spending files are not (a cycle without them has
 * no `spending_through`), nor is the lobbyist file.
 */
export async function loadBulkInputs(
  ctx: RunContext,
  cycles: readonly number[],
  keepTxn: (row: CommitteeTxnRow) => boolean = (row) => BUILD_TXN_TYPES.has(row.transactionType),
  emptyCycles: ReadonlySet<number> = new Set(),
): Promise<BulkInputs> {
  const meta = await requiredMeta(ctx, BULK_STAGE);
  const cm = new Map<string, CmRow>();
  const cmRows: CmRow[] = [];
  const ccl: CclRow[] = [];
  const txns: CommitteeTxnRow[] = [];
  const summaries = new Map<string, CommitteeSummaryRow>();
  const candidateSummaries = new Map<string, CandidateSummaryRow>();
  const webk = new Map<string, WebkRow>();
  const ie: IeNoticeRow[] = [];
  const commCosts: CommCostRow[] = [];
  const ec: EcInputRow[] = [];
  const spendingEditions = new Map<number, string | null>();
  const required = <T>(
    dataset: string,
    cycle: number,
    schema: z.ZodType<T>,
    keep?: (r: T) => boolean,
  ) => requiredFile(ctx, BULK_STAGE, bulkFileName(dataset, cycle), schema, keep);
  // A bulk file holds hundreds of thousands of kept rows; spreading them as call arguments
  // overflows the stack, so every file's rows are appended one by one.
  const append = <T>(target: T[], rows: readonly T[] | null): void => {
    for (const row of rows ?? []) {
      target.push(row);
    }
  };
  for (const cycle of cycles) {
    if (emptyCycles.has(cycle)) {
      spendingEditions.set(cycle, null);
      continue;
    }
    for (const row of await required('fec-cm', cycle, CmRowSchema)) {
      cm.set(`${String(cycle)}|${row.committeeId}`, row);
      cmRows.push(row);
    }
    append(ccl, await required('fec-ccl', cycle, CclRowSchema));
    append(txns, await required('fec-pas2', cycle, CommitteeTxnRowSchema, keepTxn));
    append(txns, await required('fec-oth', cycle, CommitteeTxnRowSchema, keepTxn));
    for (const row of await required('fec-webk', cycle, WebkRowSchema)) {
      webk.set(`${String(cycle)}|${row.committeeId}`, row);
    }
    for (const row of await required('fec-committee-summary', cycle, CommitteeSummaryRowSchema)) {
      summaries.set(`${String(cycle)}|${row.committeeId}`, row);
    }
    for (const row of await required('fec-candidate-summary', cycle, CandidateSummaryRowSchema)) {
      candidateSummaries.set(`${String(cycle)}|${row.candidateId}`, row);
    }
    const ieRows = await stageFile(
      ctx,
      BULK_STAGE,
      bulkFileName('fec-ie', cycle),
      IeNoticeRowSchema,
    );
    const ccRows = await stageFile(
      ctx,
      BULK_STAGE,
      bulkFileName('fec-comm-costs', cycle),
      CommCostRowSchema,
    );
    const ecRows = await stageFile(
      ctx,
      BULK_STAGE,
      bulkFileName('fec-ec', cycle),
      EcParsedRowSchema,
    );
    append(ie, ieRows);
    append(commCosts, ccRows);
    append(ec, ecRows);
    const dates = SPENDING_DATASETS.map((dataset) => {
      const entry = meta.datasets[`${dataset}@${String(cycle)}`];
      return entry === undefined ? null : editionDate(entry.edition);
    });
    const read = ieRows !== null && ccRows !== null && ecRows !== null;
    spendingEditions.set(
      cycle,
      read && dates.every((d): d is string => d !== null) ? ([...dates].sort()[0] ?? null) : null,
    );
  }
  const lobbyist = new Map<string, boolean>();
  for (const row of (await stageFile(
    ctx,
    BULK_STAGE,
    bulkFileName('fec-lobbyist', null),
    LobbyistRowSchema,
  )) ?? []) {
    lobbyist.set(row.committeeId, row.isLobbyist);
  }
  return {
    cycles,
    cm,
    cmRows,
    ccl,
    txns,
    summaries,
    candidateSummaries,
    webk,
    ie,
    commCosts,
    ec,
    spendingEditions,
    lobbyist,
    datasets: meta.datasets,
  };
}

// ---------------------------------------------------------------------------------------------
// The links, conduits and raw outputs

export type LinkOutputs = {
  readonly links: readonly BFinanceFilerLink[];
  readonly checked: ReadonlyMap<string, { candidateIds: string[]; candidateIdsChecked: boolean }>;
  readonly unregistered: ReadonlySet<string>;
  readonly queue: readonly LinkQueueItem[];
};

/** The newest `s07-money-links` output; `links` is required. */
export async function loadLinkOutputs(ctx: RunContext): Promise<LinkOutputs> {
  const links = await requiredFile(ctx, LINKS_STAGE, 'links', BFinanceFilerLinkSchema);
  const checked = new Map<string, { candidateIds: string[]; candidateIdsChecked: boolean }>();
  for (const row of (await stageFile(ctx, LINKS_STAGE, 'checked', LinkCheckedRowSchema)) ?? []) {
    checked.set(`${row.personKey}|${String(row.cycle)}`, {
      candidateIds: row.candidateIds,
      candidateIdsChecked: row.candidateIdsChecked,
    });
  }
  const unregistered = new Set(
    ((await stageFile(ctx, LINKS_STAGE, 'unregistered', LinkUnregisteredRowSchema)) ?? []).map(
      (row) => `${row.personKey}|${String(row.cycle)}`,
    ),
  );
  const queue = (await stageFile(ctx, LINKS_STAGE, 'queue', LinkQueueItemSchema)) ?? [];
  return { links, checked, unregistered, queue };
}

export type ConduitOutputs = {
  readonly orgPairs: readonly {
    recipient: string;
    orgName: string;
    cents: number;
    cycle: number;
  }[];
  /** `${cycle}|${committeeId}`. */
  readonly fiveOrMore: ReadonlyMap<string, boolean>;
  readonly platformCandidates: readonly LinkQueueItem[];
};

/** The newest `s07-money-conduits` output (its `_meta.json` is required; a cycle without files reads as empty). */
export async function loadConduitOutputs(
  ctx: RunContext,
  cycles: readonly number[],
): Promise<ConduitOutputs> {
  await requiredMeta(ctx, CONDUITS_STAGE);
  const orgPairs: { recipient: string; orgName: string; cents: number; cycle: number }[] = [];
  const fiveOrMore = new Map<string, boolean>();
  const platformCandidates: LinkQueueItem[] = [];
  for (const cycle of cycles) {
    const names = conduitFiles(cycle);
    for (const row of (await stageFile(ctx, CONDUITS_STAGE, names.orgPairs, OrgPairRowSchema)) ??
      []) {
      orgPairs.push({ ...row, cycle });
    }
    for (const row of (await stageFile(ctx, CONDUITS_STAGE, names.fiveFlags, FiveFlagRowSchema)) ??
      []) {
      fiveOrMore.set(`${String(cycle)}|${row.committeeId}`, row.fiveOrMore);
    }
    appendAll(
      platformCandidates,
      (await stageFile(ctx, CONDUITS_STAGE, names.platformCandidates, LinkQueueItemSchema)) ?? [],
    );
  }
  return { orgPairs, fiveOrMore, platformCandidates };
}

export type RawOutputs = {
  readonly rows: readonly BMoneyReceipt[];
  /** `${cycle}|${committeeId}`. */
  readonly checks: ReadonlyMap<string, RawCheckLine>;
};

/** The newest `s07-money-raw` output (its `_meta.json` is required; a cycle without files reads as empty). */
export async function loadRawOutputs(
  ctx: RunContext,
  cycles: readonly number[],
): Promise<RawOutputs> {
  await requiredMeta(ctx, RAW_STAGE_ID);
  const rows: BMoneyReceipt[] = [];
  const checks = new Map<string, RawCheckLine>();
  for (const cycle of cycles) {
    appendAll(
      rows,
      (await stageFile(ctx, RAW_STAGE_ID, `rows_${String(cycle)}`, BMoneyReceiptSchema)) ?? [],
    );
    for (const line of (await stageFile(
      ctx,
      RAW_STAGE_ID,
      `checks_${String(cycle)}`,
      RawCheckLineSchema,
    )) ?? []) {
      checks.set(`${String(line.cycle)}|${line.committeeId}`, line);
    }
  }
  return { rows, checks };
}

// ---------------------------------------------------------------------------------------------
// Pipeline state

/** `pipeline-state/funding/filings.ndjson.gz`, or [] when it does not exist. */
export async function loadFilingsLog(ctx: RunContext): Promise<FilingLogEntry[]> {
  const found = await ctx.bucket.getStream(bucketKeys.fundingStateKey('filings.ndjson.gz'));
  if (found === null) {
    return [];
  }
  const out: FilingLogEntry[] = [];
  for await (const entry of readNdjsonGz(found.body, FilingLogEntrySchema)) {
    out.push(entry);
  }
  return out;
}

/** The quarterly conduit list of `pipeline-state/funding/conduits.json`, or []. */
export async function loadConduitState(ctx: RunContext): Promise<ConduitRecord[]> {
  const state = await ctx.bucket.getJson(
    bucketKeys.fundingStateKey('conduits.json'),
    ConduitsStateSchema,
  );
  return state === null ? [] : [...state.conduits];
}

/** `pipeline-state/funding/dispute-filings.json`; a missing object is an empty list. */
export async function loadDisputeFilings(ctx: RunContext): Promise<DisputeFilingsState> {
  const state = await ctx.bucket.getJson(
    bucketKeys.fundingStateKey('dispute-filings.json'),
    DisputeFilingsStateSchema,
  );
  return state ?? { version: 1, entries: [] };
}

// ---------------------------------------------------------------------------------------------
// Indexes over the links

export type LinkIndexes = {
  /** The kind of a committee P-, A-, D- or J-linked to a covered person in the cycle. */
  recipientKind(committeeId: string, cycle: number): 'campaign' | 'leadership_pac' | 'jfc' | null;
  /** The joint committees J-linked to a person the campaign is P- or A-linked to. */
  jfcsOfCampaign(campaignCommitteeId: string, cycle: number): readonly string[];
  /** The people a committee is linked to in the cycle. */
  personsOfCommittee(committeeId: string, cycle: number): readonly string[];
  /** Whether a candidate id has a candidate link in the cycle. */
  candidateLinked(candidateId: string, cycle: number): boolean;
  /** Every candidate id with a candidate link in any cycle. */
  readonly candidateIds: ReadonlySet<string>;
  /** The people a candidate id is linked to, any cycle. */
  personsOfCandidate(candidateId: string): readonly string[];
};

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [value]);
  } else {
    list.push(value);
  }
}

export function indexLinks(links: readonly BFinanceFilerLink[]): LinkIndexes {
  const committee = new Map<string, BFinanceFilerLink[]>();
  const byPerson = new Map<string, BFinanceFilerLink[]>();
  const candidateCycles = new Set<string>();
  const candidatePersons = new Map<string, Set<string>>();
  for (const link of links) {
    if (link.scope !== 'federal') {
      continue;
    }
    push(byPerson, `${link.person_key}|${String(link.cycle)}`, link);
    if (link.filer_kind === 'fec_committee' && link.fec_committee_id !== null) {
      push(committee, `${String(link.cycle)}|${link.fec_committee_id}`, link);
    }
    if (link.filer_kind === 'fec_candidate' && link.fec_candidate_id !== null) {
      candidateCycles.add(`${String(link.cycle)}|${link.fec_candidate_id}`);
      const set = candidatePersons.get(link.fec_candidate_id) ?? new Set<string>();
      set.add(link.person_key);
      candidatePersons.set(link.fec_candidate_id, set);
    }
  }
  const kindOrder = ['campaign', 'leadership_pac', 'jfc'] as const;
  return {
    recipientKind(committeeId, cycle) {
      const kinds = new Set(
        (committee.get(`${String(cycle)}|${committeeId}`) ?? []).map((link) => link.link_kind),
      );
      return kindOrder.find((kind) => kinds.has(kind)) ?? null;
    },
    jfcsOfCampaign(campaignCommitteeId, cycle) {
      const persons = (committee.get(`${String(cycle)}|${campaignCommitteeId}`) ?? [])
        .filter((link) => link.link_kind === 'campaign')
        .map((link) => link.person_key);
      const out = new Set<string>();
      for (const person of persons) {
        for (const link of byPerson.get(`${person}|${String(cycle)}`) ?? []) {
          if (link.link_kind === 'jfc' && link.fec_committee_id !== null) {
            out.add(link.fec_committee_id);
          }
        }
      }
      return [...out].sort();
    },
    personsOfCommittee(committeeId, cycle) {
      return [
        ...new Set(
          (committee.get(`${String(cycle)}|${committeeId}`) ?? []).map((link) => link.person_key),
        ),
      ].sort();
    },
    candidateLinked(candidateId, cycle) {
      return candidateCycles.has(`${String(cycle)}|${candidateId}`);
    },
    candidateIds: new Set(candidatePersons.keys()),
    personsOfCandidate(candidateId) {
      return [...(candidatePersons.get(candidateId) ?? [])].sort();
    },
  };
}

/** Person key → the federal office the person holds or files for. */
export function personOffices(
  officeholders: readonly BOfficeholder[],
  filed: readonly FiledCandidate[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const holder of [...officeholders].sort((a, b) => (a.source_key < b.source_key ? -1 : 1))) {
    if (!out.has(holder.person_key)) {
      out.set(holder.person_key, holder.office_key);
    }
  }
  for (const filing of filed) {
    if (!out.has(filing.personKey)) {
      out.set(filing.personKey, filing.officeKey);
    }
  }
  return out;
}

/**
 * The number of federal elections (1 to 4) of the office of the person a recipient committee is
 * linked to, in the cycle; null when no office or election is known (the input of the small-group
 * test, L-money-small-group).
 */
export function electionsInCycleOf(
  links: LinkIndexes,
  offices: ReadonlyMap<string, string>,
  elections: readonly FederalElection[],
): (recipientCommitteeId: string, cycle: number) => number | null {
  const byOffice = new Map<string, FederalElection[]>();
  for (const election of elections) {
    push(byOffice, election.officeKey, election);
  }
  return (recipient, cycle) => {
    const from = cycleStart(cycle);
    const to = cycleEnd(cycle);
    for (const person of links.personsOfCommittee(recipient, cycle)) {
      const office = offices.get(person);
      if (office === undefined) {
        continue;
      }
      const count = (byOffice.get(office) ?? []).filter(
        (e) => e.date >= from && e.date <= to,
      ).length;
      if (count > 0) {
        return Math.min(count, 4);
      }
    }
    return null;
  };
}

/** The federal offices' keys by type, for the officeholders the windows and comparisons read. */
export function federalHolders(
  officeholders: readonly BOfficeholder[],
  offices: readonly FederalOffice[],
): { personKey: string; officeKey: string; officeType: 'us-house' | 'us-senate' }[] {
  const typeOf = new Map(offices.map((office) => [office.officeKey, office.officeType]));
  const out: { personKey: string; officeKey: string; officeType: 'us-house' | 'us-senate' }[] = [];
  for (const holder of officeholders) {
    const officeType = typeOf.get(holder.office_key);
    if (officeType !== undefined) {
      out.push({ personKey: holder.person_key, officeKey: holder.office_key, officeType });
    }
  }
  return out.sort((a, b) =>
    a.personKey < b.personKey
      ? -1
      : a.personKey > b.personKey
        ? 1
        : a.officeKey < b.officeKey
          ? -1
          : 1,
  );
}

// ---------------------------------------------------------------------------------------------
// The winners' benchmark (PIPE-money-win-benchmarks): every scope's rows of a stage file.

const SCOPE_META = /^([A-Z]{2})\/_meta\.json$/;

/**
 * The rows of one file across every scope (states and `US`) of a stage's newest complete output,
 * filtered while they stream; a scope whose output lacks the file or does not match is skipped
 * with the `money.input_missing` warning.
 */
async function rowsOfEveryScope<T>(
  ctx: RunContext,
  stage: StageId,
  file: string,
  schema: z.ZodType<T>,
  keep: (row: T) => boolean,
): Promise<T[]> {
  const sample = bucketKeys.stageMeta(stage, 'US');
  const prefix = sample.slice(0, sample.length - 'US/_meta.json'.length);
  const scopes: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const scope = SCOPE_META.exec(info.key.slice(prefix.length))?.[1];
    if (scope !== undefined) {
      scopes.push(scope);
    }
  }
  const out: T[] = [];
  for (const scope of scopes.sort()) {
    const meta = await readStageMeta(ctx.bucket, stage, scope);
    if (meta === null || !meta.files.some((entry) => entry.name === file)) {
      continue;
    }
    try {
      for await (const row of readStageRows(ctx, stage, scope, file, schema)) {
        if (keep(row)) {
          out.push(row);
        }
      }
    } catch (error) {
      if (
        error instanceof StageOutputMismatchError ||
        error instanceof StageOutputMissingError ||
        error instanceof NdjsonLineError
      ) {
        ctx.log.warn('money.input_missing', { stage, scope, file });
        continue;
      }
      throw error;
    }
  }
  return out;
}

/** The certified general results of the federal offices (stage 7's outputs). */
export async function loadCertifiedFederalResults(
  ctx: RunContext,
  offices: readonly FederalOffice[],
): Promise<BResult[]> {
  const keys = new Set(offices.map((office) => office.officeKey));
  return rowsOfEveryScope(
    ctx,
    's07-results',
    'results',
    BResultSchema,
    (row) => row.certified && row.kind === 'general' && keys.has(row.office_key),
  );
}

/** Every holder, current or past, of the federal offices, from stage 2's and stage 9's outputs. */
export async function loadFederalHolderHistory(
  ctx: RunContext,
  offices: readonly FederalOffice[],
): Promise<BOfficeholder[]> {
  const keys = new Set(offices.map((office) => office.officeKey));
  const keep = (row: BOfficeholder) => keys.has(row.office_key);
  const rows = [
    ...(await rowsOfEveryScope(ctx, 's02-known', 'officeholders', BOfficeholderSchema, keep)),
    ...(await rowsOfEveryScope(ctx, 's09-people', 'officeholders', BOfficeholderSchema, keep)),
  ];
  return [...new Map(rows.map((row) => [`${row.source_key}|${row.since ?? ''}`, row])).values()];
}

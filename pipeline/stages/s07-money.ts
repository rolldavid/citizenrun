// Stage 7, money (PIPE-results-money, D-324): the ending cash of incumbent members of Congress from
// the FEC all-candidates files, as facts on their current officeholder rows. Cash is the summary
// file's COH_COP, never a sum of transactions. A state with registered finance adapters then adds
// its officeholders' ending balances, state-level and local (PIPE-state-finance), also never a sum.
// The stage runs every day: the FEC all-candidates summary files are read on every non-`--due`
// daily run (0.2 MB); `--due` runs only the finance states inside a report deadline window
// (data/finance-calendars.yaml), skips the FEC step, and carries the state's last FEC part.
import { BOfficeSchema, BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import type { BOfficeholder } from '@citizenrun/shared';
import { z } from 'zod';
import { loadParseContext } from '../filings/context.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { writeConflicts } from '../lib/conflicts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { loadFinanceCalendars } from '../lib/data-files.ts';
import type { FinanceCalendarRow } from '../lib/data-files.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageMeta, StageModule, StageResult } from '../lib/runner.ts';
import { loadLegislators } from '../sources/congress.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import { FinanceAllSkippedError, isAllSkippedFinanceCounts } from '../sources/finance/common.ts';
import type { FinanceSummaryCounts } from '../sources/finance/types.ts';
import { FINANCE_ADAPTERS, financeAdaptersOf } from '../sources/finance-adapters.ts';
import type { RegisteredFinanceAdapter } from '../sources/finance-adapters.ts';
import { balanceFacts } from '../sources/finance.ts';
import type { FinanceEdition, OfficeholderRef, SourcedBalance } from '../sources/finance.ts';
import {
  FEC_WEBALL_DATASET,
  WeballArchiveError,
  WeballFormatError,
  fecIdsToBioguide,
  loadWeball,
} from '../sources/fec.ts';
import type { WeballRow } from '../sources/fec.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';

/** The files this stage writes, by their `writeRows` names. */
export const S07_MONEY_FILES = Object.freeze({ facts: 'facts', coverage: 'coverage' });

/** The blocking check: both cycle files parsed. */
export const WEBALL_FORMAT_CHECK = 'weball_format';

/** The blocking check of a finance state: an edition of its finance dataset is stored. */
export const FINANCE_EDITION_CHECK = 'finance_edition';

/** The check of a finance state's matched balances, with its counts as JSON. */
export const FINANCE_BALANCES_CHECK = 'finance_balances';

/** The alarm check emitted when a finance summary file skips every row it parsed. */
export const FINANCE_ALL_SKIPPED_CHECK = 'finance_all_skipped';

export type FinanceAllSkippedAlarm = {
  readonly adapterId: string;
  readonly state: string;
  readonly rowsRead: number;
  readonly incompleteSkipped: number;
};

/**
 * Flags a campaign-finance file as a failure when every parsed row was skipped (`rowsRead > 0`
 * and `rowsEmitted === 0`), unless the adapter is explicitly listed in `knownReasons`.
 */
export function evaluateFinanceAllSkippedAlarm(input: {
  readonly adapterId: string;
  readonly state: string;
  readonly counts: Pick<FinanceSummaryCounts, 'rowsRead' | 'rowsEmitted' | 'incompleteSkipped'>;
  readonly knownReasons?: Readonly<Record<string, string>>;
}): FinanceAllSkippedAlarm | null {
  if (!isAllSkippedFinanceCounts(input.counts)) return null;
  if (input.knownReasons !== undefined && Object.hasOwn(input.knownReasons, input.adapterId)) {
    return null;
  }
  return {
    adapterId: input.adapterId,
    state: input.state,
    rowsRead: input.counts.rowsRead,
    incompleteSkipped: input.counts.incompleteSkipped,
  };
}

const CoverageRowSchema = z.strictObject({
  name: z.string().min(1).max(200),
  value: z.int().min(0),
});

/** The prefix of the FEC's candidate pages, the source of every FEC cash fact. */
const FEC_CANDIDATE_PAGES = 'https://www.fec.gov/data/candidate/';

/** The FEC's page of a candidate (P8-24). */
export function candidatePageUrl(candId: string): string {
  return `${FEC_CANDIDATE_PAGES}${encodeURIComponent(candId)}/`;
}

const BIOGUIDE_KEY = /^bioguide:([A-Z]\d{6})$/;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The first letter of the CAND_ID of a campaign for an office type: S for the Senate, H for the House. */
const FEC_OFFICE_LETTER: Readonly<Record<string, string>> = Object.freeze({
  'us-senate': 'S',
  'us-house': 'H',
});

/** Missing cash sorts below every value. */
function cashOrder(row: WeballRow): number {
  return row.cohCopCents ?? Number.NEGATIVE_INFINITY;
}

/**
 * True when `a` is the better row: the later coverage end, then the later cycle on the same date,
 * then the larger cash, then the CAND_ID in byte order, so the choice never depends on file order.
 */
function better(a: WeballRow, b: WeballRow): boolean {
  const aEnd = a.coverageEnd ?? '';
  const bEnd = b.coverageEnd ?? '';
  if (aEnd !== bEnd) {
    return aEnd > bEnd;
  }
  if (a.cycle !== b.cycle) {
    return a.cycle > b.cycle;
  }
  if (cashOrder(a) !== cashOrder(b)) {
    return cashOrder(a) > cashOrder(b);
  }
  return byteOrder(a.candId, b.candId) < 0;
}

/**
 * The row of a holder's cash among their person's incumbent rows: only the campaigns for the office
 * held when one of them is listed (a senator's old House committee is never her Senate cash, D-324),
 * then the newest of those.
 */
function holderRow(
  rows: readonly WeballRow[],
  officeTypeId: string | undefined,
): WeballRow | undefined {
  const letter = officeTypeId === undefined ? undefined : FEC_OFFICE_LETTER[officeTypeId];
  const forOffice = letter === undefined ? [] : rows.filter((row) => row.candId.startsWith(letter));
  const pool = forOffice.length > 0 ? forOffice : rows;
  let best: WeballRow | undefined;
  for (const row of pool) {
    if (best === undefined || better(row, best)) {
      best = row;
    }
  }
  return best;
}

/**
 * The cash facts of the officeholder rows: for each current holder whose person is a member of
 * Congress, three facts from one incumbent row across both cycles: a campaign for the office the
 * holder holds (by `officeTypes`, the office type of each office key) when the person has one,
 * then the newest coverage end. Counts: `incumbents` and `matched` are distinct incumbent CAND_IDs
 * (matched to a bioguide id or not, `fec_unmatched`); `coverage_end_missing` counts incumbent rows
 * with no readable date; `cash_invalid` counts members whose chosen row has no readable or a
 * negative cash value.
 */
export function cashFacts(input: {
  rows: readonly WeballRow[];
  fecToBioguide: ReadonlyMap<string, string>;
  officeholders: readonly BOfficeholder[];
  officeTypes?: ReadonlyMap<string, string>;
  checkedAt: string;
}): { facts: readonly Fact[]; counts: Readonly<Record<string, number>> } {
  const incumbents = new Set<string>();
  const unmatched = new Set<string>();
  let coverageEndMissing = 0;
  const perPerson = new Map<string, WeballRow[]>();
  for (const row of input.rows) {
    if (row.ici !== 'I') {
      continue;
    }
    incumbents.add(row.candId);
    const bioguide = input.fecToBioguide.get(row.candId);
    if (bioguide === undefined) {
      unmatched.add(row.candId);
      continue;
    }
    if (row.coverageEnd === null) {
      coverageEndMissing += 1;
      continue;
    }
    const known = perPerson.get(bioguide) ?? [];
    known.push(row);
    perPerson.set(bioguide, known);
  }

  const facts: Fact[] = [];
  let cashInvalid = 0;
  const holders = [...input.officeholders].sort((a, b) => byteOrder(a.source_key, b.source_key));
  for (const holder of holders) {
    const bioguide = BIOGUIDE_KEY.exec(holder.person_key)?.[1];
    if (bioguide === undefined || holder.until !== null) {
      continue;
    }
    const row = holderRow(perPerson.get(bioguide) ?? [], input.officeTypes?.get(holder.office_key));
    if (row === undefined || row.coverageEnd === null) {
      continue;
    }
    if (row.cohCopCents === null || row.cohCopCents < 0) {
      cashInvalid += 1;
      continue;
    }
    const url = candidatePageUrl(row.candId);
    const quote = `${row.candId} COH_COP ${row.cohCopText} CVG_END_DT ${row.coverageEndText}`;
    const values: readonly [string, number | string][] = [
      ['cash_on_hand_cents', row.cohCopCents],
      ['cash_as_of', row.coverageEnd],
      ['cash_source_url', url],
    ];
    for (const [field, value] of values) {
      facts.push(
        FactSchema.parse({
          table: 'officeholders',
          key: holder.source_key,
          field,
          value,
          evidence: {
            kind: 'dataset',
            value,
            source_url: url,
            quote,
            rule_citation: null,
            checked_at: input.checkedAt,
          },
          origin: 's07-money',
        }),
      );
    }
  }
  return {
    facts,
    counts: {
      incumbents: incumbents.size,
      matched: incumbents.size - unmatched.size,
      fec_unmatched: unmatched.size,
      coverage_end_missing: coverageEndMissing,
      cash_invalid: cashInvalid,
      facts: facts.length,
    },
  };
}

export type { FinanceEdition } from '../sources/finance.ts';

export type S07MoneyDeps = {
  readonly loadWeball: typeof loadWeball;
  readonly loadLegislators: typeof loadLegislators;
  /** The registered finance adapters; FINANCE_ADAPTERS unless a test gives others. */
  readonly financeAdapters?: readonly RegisteredFinanceAdapter[];
  /** The stored edition a finance adapter reads, or null when there is none; the entry's own by default. */
  readonly financeEdition?: (ctx: RunContext, adapterId: string) => Promise<FinanceEdition | null>;
  /** `money --due`: only the finance states inside a report deadline window, and no FEC step. */
  readonly due?: boolean;
  /** The finance states' report calendars; data/finance-calendars.yaml by default. */
  readonly financeCalendars?: () => Promise<readonly FinanceCalendarRow[]>;
};

const DEFAULT_DEPS: S07MoneyDeps = { loadWeball, loadLegislators };

/** The days after a report due date that its deadline window still holds (D-945: d <= today <= d + 2). */
export const DUE_WINDOW_DAYS = 2;

/** `iso` plus `days` days, as an ISO date. */
function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * The states `money --due` runs on `today`: those with a registered finance adapter whose calendar
 * holds a due date d with d <= today <= d + 2.
 */
export function dueFinanceStates(input: {
  readonly today: string;
  readonly calendars: readonly FinanceCalendarRow[];
  readonly adapters: readonly RegisteredFinanceAdapter[];
}): ReadonlySet<string> {
  const finance = new Set<string>(input.adapters.map((entry) => entry.adapter.state));
  const due = new Set<string>();
  for (const row of input.calendars) {
    if (
      finance.has(row.state) &&
      row.due_dates.some(
        (date) => date <= input.today && input.today <= addDays(date, DUE_WINDOW_DAYS),
      )
    ) {
      due.add(row.state);
    }
  }
  return due;
}

/** Stage 7's money step. */
export function makeS07Money(deps: S07MoneyDeps = DEFAULT_DEPS): StageModule {
  const adapters = deps.financeAdapters ?? FINANCE_ADAPTERS;
  // The due states of a run, read once per run context.
  const dueByRun = new WeakMap<RunContext, Promise<ReadonlySet<string>>>();
  const dueStates = (ctx: RunContext): Promise<ReadonlySet<string>> => {
    let due = dueByRun.get(ctx);
    if (due === undefined) {
      due = (deps.financeCalendars ?? loadFinanceCalendars)().then((calendars) =>
        dueFinanceStates({ today: ctx.today, calendars, adapters }),
      );
      dueByRun.set(ctx, due);
    }
    return due;
  };
  return {
    id: 's07-money',
    milestone: 3,
    blockingChecks: [WEBALL_FORMAT_CHECK],
    async states(ctx) {
      const states = await listStageStates(ctx, 's02-known');
      if (deps.due !== true) {
        return states;
      }
      const due = await dueStates(ctx);
      return states.filter((state) => due.has(state));
    },
    async run(ctx, state, opts): Promise<StageResult> {
      if (deps.due === true && !(await dueStates(ctx)).has(state)) {
        // Outside every deadline window: the state keeps its last output (PIPE-runner rule 4).
        ctx.log.info('s07_money.not_due', { state });
        return { skipped: true, files: [], checks: [], datasets: {} };
      }
      return runState(ctx, state, opts, deps);
    },
  };
}

type DatasetEntry = StageResult['datasets'][string];
type Check = { name: string; passed: boolean; detail: string };

/** The FEC part of a state's output: its facts, coverage, datasets and format check. */
type FecPart = {
  facts: readonly Fact[];
  coverage: readonly z.infer<typeof CoverageRowSchema>[];
  datasets: Record<string, DatasetEntry>;
  check: Check | null;
};

/** Stage meta helper: kept for tests that inspect prior FEC checks. */
async function carriedFecPart(
  ctx: RunContext,
  state: string,
  previous: StageMeta | null,
): Promise<FecPart> {
  if (previous === null) {
    return { facts: [], coverage: [], datasets: {}, check: null };
  }
  const facts = (
    (await loadStageRows(ctx, 's07-money', state, S07_MONEY_FILES.facts, FactSchema)) ?? []
  ).filter((fact) => fact.evidence.source_url?.startsWith(FEC_CANDIDATE_PAGES) === true);
  const coverage =
    (await loadStageRows(ctx, 's07-money', state, S07_MONEY_FILES.coverage, CoverageRowSchema)) ??
    [];
  const datasets = Object.fromEntries(
    Object.entries(previous.datasets).filter(([key]) => key.startsWith(`${FEC_WEBALL_DATASET}:`)),
  );
  const check = previous.checks.find((entry) => entry.name === WEBALL_FORMAT_CHECK) ?? null;
  return { facts, coverage, datasets, check };
}

/** The FEC part read from the FEC files, or the failed weball_format check of a file of the wrong shape. */
async function readFecPart(
  ctx: RunContext,
  state: string,
  deps: S07MoneyDeps,
): Promise<FecPart | Check> {
  let weball;
  try {
    weball = await deps.loadWeball(ctx);
  } catch (error) {
    if (error instanceof WeballFormatError) {
      const detail = `line ${String(error.lineNumber)}: ${String(error.fieldCount)} fields`;
      return { name: WEBALL_FORMAT_CHECK, passed: false, detail };
    }
    if (error instanceof WeballArchiveError) {
      const detail = `${String(error.members)} text members`;
      return { name: WEBALL_FORMAT_CHECK, passed: false, detail };
    }
    throw error;
  }
  const { map, conflicts } = fecIdsToBioguide((await deps.loadLegislators(ctx)).text);
  const officeholders =
    (await loadStageRows(ctx, 's02-known', state, 'officeholders', BOfficeholderSchema)) ?? [];
  const offices = (await loadStageRows(ctx, 's02-known', state, 'offices', BOfficeSchema)) ?? [];
  const { facts, counts } = cashFacts({
    // A state's incumbents are the rows of its office state.
    rows: weball.rows.filter((row) => row.officeState === state),
    fecToBioguide: map,
    officeholders,
    officeTypes: new Map(offices.map((office) => [office.slug, office.office_type_id])),
    checkedAt: ctx.now.toISOString(),
  });
  const coverage = Object.entries({ ...counts, fec_ids_conflicts: conflicts })
    .map(([name, value]) => CoverageRowSchema.parse({ name, value }))
    .sort((a, b) => byteOrder(a.name, b.name));
  ctx.log.info('s07_money.state', { state, ...counts });
  return {
    facts,
    coverage,
    datasets: { ...weball.datasets },
    check: {
      name: WEBALL_FORMAT_CHECK,
      passed: true,
      detail: `rows=${String(weball.rows.length)}`,
    },
  };
}

async function runState(
  ctx: RunContext,
  state: string,
  opts: Parameters<StageModule['run']>[2],
  deps: S07MoneyDeps,
): Promise<StageResult> {
  // The FEC files are read on every non-`--due` daily run; `--due` carries the last FEC part.
  const previous = await readStageMeta(ctx.bucket, 's07-money', state);
  let fec: FecPart;
  if (deps.due !== true) {
    const read = await readFecPart(ctx, state, deps);
    if (!('facts' in read)) {
      return { files: [], checks: [read], datasets: {} };
    }
    fec = read;
  } else {
    fec = await carriedFecPart(ctx, state, previous);
    ctx.log.info('s07_money.fec_carried', { state, facts: fec.facts.length });
  }
  const checks: Check[] = fec.check === null ? [] : [fec.check];
  const datasets: Record<string, DatasetEntry> = { ...fec.datasets };
  const registered = financeAdaptersOf(state, deps.financeAdapters ?? FINANCE_ADAPTERS);
  let financeFacts: readonly Fact[] = [];
  if (registered.length > 0) {
    const finance = await financeStep(ctx, state, registered, deps, previous);
    checks.push(...finance.checks);
    Object.assign(datasets, finance.datasets);
    financeFacts = finance.facts;
    if (finance.conflicts !== null) {
      await writeCashConflicts(ctx, state, finance.conflicts, opts.dryRun);
    }
  }
  const files = [
    // The FEC facts, then the finance facts: federal and state officeholders have different keys.
    await opts.out.writeRows(S07_MONEY_FILES.facts, [...fec.facts, ...financeFacts]),
    await opts.out.writeRows(S07_MONEY_FILES.coverage, fec.coverage),
  ];
  return { files, checks, datasets };
}

/**
 * Replaces the state's cash conflicts (`reports/conflicts/s07-money/<ST>.ndjson.gz`) when the run
 * has any, or when an earlier run wrote some, so a settled conflict leaves the list. A dry run
 * writes nothing.
 */
async function writeCashConflicts(
  ctx: RunContext,
  state: string,
  rows: readonly ConflictRow[],
  dryRun: boolean,
): Promise<void> {
  if (dryRun) {
    return;
  }
  if (
    rows.length > 0 ||
    (await ctx.bucket.head(bucketKeys.conflictsReport('s07-money', state))) !== null
  ) {
    await writeConflicts(ctx, 's07-money', state, rows);
  }
}

const PersonNameFields = z.object({
  source_key: BPersonSchema.shape.source_key,
  first_name: BPersonSchema.shape.first_name,
  last_name: BPersonSchema.shape.last_name,
});
const OfficeholderFields = z.object({
  source_key: z.string(),
  office_key: z.string(),
  person_key: z.string(),
  until: z.string().nullable(),
});

/** The edition record's download date, or the edition itself when the record is unreadable. */
async function downloadedOn(ctx: RunContext, dataset: string, edition: string): Promise<string> {
  const record = await ctx.bucket.readIndexFile(
    bucketKeys.dataset(dataset, edition, EDITION_RECORD_FILE),
    EditionRecordSchema,
  );
  return record?.downloaded_on ?? edition;
}

function urlHost(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === '') {
    return null;
  }
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Carries forward previously written non-FEC finance facts for skipped or failing adapters so a
 * single adapter's missing edition or error keeps its last good facts without wiping or blocking
 * other adapters or federal money.
 */
async function carriedFinanceFacts(input: {
  readonly ctx: RunContext;
  readonly state: string;
  readonly previous: StageMeta | null;
  readonly skippedIds: readonly string[];
  readonly succeededIds: readonly string[];
  readonly freshFacts: readonly Fact[];
  readonly freshBalances: readonly SourcedBalance[];
}): Promise<readonly Fact[]> {
  if (input.previous === null || input.skippedIds.length === 0) {
    return [];
  }
  const priorFacts = (
    (await loadStageRows(input.ctx, 's07-money', input.state, S07_MONEY_FILES.facts, FactSchema)) ??
    []
  ).filter((fact) => fact.evidence.source_url?.startsWith(FEC_CANDIDATE_PAGES) !== true);
  if (priorFacts.length === 0) {
    return [];
  }
  if (input.succeededIds.length === 0) {
    return priorFacts;
  }
  const skippedHosts = new Set<string>();
  for (const id of input.skippedIds) {
    const host = urlHost(input.previous.datasets[id]?.source_url);
    if (host !== null) {
      skippedHosts.add(host);
    }
  }
  const succeededHosts = new Set<string>();
  for (const id of input.succeededIds) {
    const host = urlHost(input.previous.datasets[id]?.source_url);
    if (host !== null) {
      succeededHosts.add(host);
    }
  }
  for (const balance of input.freshBalances) {
    const host = urlHost(balance.sourceUrl);
    if (host !== null) {
      succeededHosts.add(host);
    }
  }
  const freshHolderKeys = new Set(input.freshFacts.map((fact) => `${fact.table}|${fact.key}`));
  const seen = new Set(
    input.freshFacts.map(
      (fact) => `${fact.table}|${fact.key}|${fact.field}|${fact.evidence.source_url ?? ''}`,
    ),
  );
  const kept: Fact[] = [];
  for (const fact of priorFacts) {
    const host = urlHost(fact.evidence.source_url);
    const exclusivelySkippedHost =
      host !== null && skippedHosts.has(host) && !succeededHosts.has(host);
    const uncoveredHolder = !freshHolderKeys.has(`${fact.table}|${fact.key}`);
    if (!exclusivelySkippedHost && !uncoveredHolder) {
      continue;
    }
    const dedupeKey = `${fact.table}|${fact.key}|${fact.field}|${fact.evidence.source_url ?? ''}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    kept.push(fact);
  }
  return kept;
}

/**
 * A finance state's step: the balances of every registered adapter of the state, each tagged with
 * its adapter id, matched to the state's current officeholders, state-level and local, by exact
 * normalized first and last name and office. When one adapter has no edition or fails, it keeps its
 * last good edition and facts and skips only its own part — never wiping or blocking federal money
 * or other healthy adapters for that state. Logs counts only, never a name or an amount.
 */
async function financeStep(
  ctx: RunContext,
  state: string,
  registered: readonly RegisteredFinanceAdapter[],
  deps: S07MoneyDeps,
  previous: StageMeta | null,
): Promise<{
  facts: readonly Fact[];
  conflicts: readonly ConflictRow[] | null;
  checks: Check[];
  datasets: Record<string, DatasetEntry>;
}> {
  const datasets: Record<string, DatasetEntry> = {};
  const editions: string[] = [];
  const missing: string[] = [];
  const allSkippedChecks: Check[] = [];
  const succeeded: RegisteredFinanceAdapter[] = [];
  const balances: SourcedBalance[] = [];
  const perSource: Record<string, number> = {};

  for (const entry of registered) {
    const { adapter } = entry;
    let edition: FinanceEdition | null;
    try {
      edition =
        deps.financeEdition === undefined
          ? await entry.ensureEdition(ctx)
          : await deps.financeEdition(ctx, adapter.id);
    } catch (error) {
      if (error instanceof FinanceAllSkippedError) {
        ctx.log.warn('finance.all_skipped_alarm', {
          adapter: adapter.id,
          state,
          rowsRead: error.rowsRead,
          incompleteSkipped: error.incompleteSkipped,
        });
        allSkippedChecks.push({
          name: `${FINANCE_ALL_SKIPPED_CHECK}:${state}:${adapter.id}`,
          passed: false,
          detail: JSON.stringify({
            adapter: adapter.id,
            rowsRead: error.rowsRead,
            incompleteSkipped: error.incompleteSkipped,
          }),
        });
      } else {
        ctx.log.warn('finance.adapter_failed', {
          adapter: adapter.id,
          state,
          phase: 'edition',
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
      edition = null;
    }
    if (edition === null) {
      ctx.log.warn('finance.no_edition', { adapter: adapter.id, state });
      missing.push(adapter.id);
      const priorDataset = previous?.datasets[adapter.id];
      if (priorDataset !== undefined) {
        datasets[adapter.id] = priorDataset;
      }
      continue;
    }
    const adapterBalances: SourcedBalance[] = [];
    try {
      for await (const balance of adapter.balances(ctx)) {
        adapterBalances.push({ ...balance, sourceId: adapter.id });
      }
    } catch (error) {
      if (error instanceof FinanceAllSkippedError) {
        ctx.log.warn('finance.all_skipped_alarm', {
          adapter: adapter.id,
          state,
          rowsRead: error.rowsRead,
          incompleteSkipped: error.incompleteSkipped,
        });
        allSkippedChecks.push({
          name: `${FINANCE_ALL_SKIPPED_CHECK}:${state}:${adapter.id}`,
          passed: false,
          detail: JSON.stringify({
            adapter: adapter.id,
            rowsRead: error.rowsRead,
            incompleteSkipped: error.incompleteSkipped,
          }),
        });
      } else {
        ctx.log.warn('finance.adapter_failed', {
          adapter: adapter.id,
          state,
          phase: 'balances',
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
      missing.push(adapter.id);
      const priorDataset = previous?.datasets[adapter.id];
      if (priorDataset !== undefined) {
        datasets[adapter.id] = priorDataset;
      }
      continue;
    }
    datasets[adapter.id] = {
      edition: edition.edition,
      downloaded_on: await downloadedOn(ctx, adapter.id, edition.edition),
      source_url: edition.sourceUrl,
    };
    editions.push(
      registered.length === 1 ? `edition ${edition.edition}` : `${adapter.id} ${edition.edition}`,
    );
    perSource[adapter.id] = adapterBalances.length;
    balances.push(...adapterBalances);
    succeeded.push(entry);
  }

  const editionCheck = `${FINANCE_EDITION_CHECK}:${state}`;
  const editionResult: Check =
    missing.length === 0
      ? { name: editionCheck, passed: true, detail: editions.join(', ') }
      : {
          name: editionCheck,
          passed: false,
          detail:
            registered.length === 1
              ? 'no edition'
              : `no edition: ${missing.join(', ')}${editions.length > 0 ? `; kept: ${editions.join(', ')}` : ''}`,
        };

  if (succeeded.length === 0) {
    const carried = await carriedFinanceFacts({
      ctx,
      state,
      previous,
      skippedIds: missing,
      succeededIds: [],
      freshFacts: [],
      freshBalances: [],
    });
    const emptyCounts = {
      matched: 0,
      matchedLocal: 0,
      unmatchedOffice: 0,
      unmatchedName: 0,
      ambiguous: 0,
      conflicts: 0,
    };
    return {
      facts: carried,
      conflicts: null,
      checks: [
        editionResult,
        ...allSkippedChecks,
        {
          name: `${FINANCE_BALANCES_CHECK}:${state}`,
          passed: true,
          detail: JSON.stringify(emptyCounts),
        },
      ],
      datasets,
    };
  }

  // The state's offices and current holders: the expanded and the known offices of stage 4 and
  // stage 2 (legislators' seats among them), and the holders of the local bodies stage,
  // then stage 9's, then stage 2's (the legislators), the first row of each key kept, as the
  // bundle keeps a local body's holder over an earlier row of the same key.
  const parse = await loadParseContext(ctx, state, ctx.today);
  const holders = new Map<
    string,
    { officeSlug: string; personKey: string; until: string | null }
  >();
  const localHolders =
    (await loadStageRows(ctx, 's09-local', state, 'officeholders', OfficeholderFields)) ?? [];
  for (const row of localHolders) {
    if (!holders.has(row.source_key)) {
      holders.set(row.source_key, {
        officeSlug: row.office_key,
        personKey: row.person_key,
        until: row.until,
      });
    }
  }
  for (const holder of parse.officeholders) {
    if (!holders.has(holder.key)) {
      holders.set(holder.key, {
        officeSlug: holder.officeSlug,
        personKey: holder.personKey,
        until: holder.until,
      });
    }
  }
  const knownHolders =
    (await loadStageRows(ctx, 's02-known', state, 'officeholders', OfficeholderFields)) ?? [];
  for (const row of knownHolders) {
    if (!holders.has(row.source_key)) {
      holders.set(row.source_key, {
        officeSlug: row.office_key,
        personKey: row.person_key,
        until: row.until,
      });
    }
  }
  const names = new Map<string, { first: string | null; last: string | null }>();
  for (const stage of ['s09-local', 's09-people', 's02-known'] as const) {
    for (const person of (await loadStageRows(ctx, stage, state, 'people', PersonNameFields)) ??
      []) {
      if (!names.has(person.source_key)) {
        names.set(person.source_key, { first: person.first_name, last: person.last_name });
      }
    }
  }
  const refs: OfficeholderRef[] = [...holders.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([key, holder]) => ({
      sourceKey: key,
      officeSlug: holder.officeSlug,
      firstName: names.get(holder.personKey)?.first ?? null,
      lastName: names.get(holder.personKey)?.last ?? null,
      current: holder.until === null,
    }));

  const offices = parse.offices;
  const jurisdictions = parse.jurisdictions;
  const resolvers = new Map(succeeded.map((entry) => [entry.adapter.id, entry.resolveOffice]));
  const stateKey = `state:${state}`;
  const officeUnits = new Map(offices.map((office) => [office.slug, office.jurisdictionKey]));
  const result = balanceFacts({
    balances,
    officeholders: refs,
    resolveOffice: (text, sourceId) =>
      resolvers.get(sourceId)?.(text, offices, jurisdictions) ?? null,
    // Every registered adapter reads a state authority's own file, in registry order.
    authority: succeeded.map((entry) => entry.adapter.id),
    // A local office: one of a county, city, township, school or special district, never the state's.
    isLocalOffice: (slug) => {
      const unit = officeUnits.get(slug);
      return unit !== undefined && unit !== stateKey;
    },
    checkedAt: ctx.now.toISOString(),
  });
  const carried = await carriedFinanceFacts({
    ctx,
    state,
    previous,
    skippedIds: missing,
    succeededIds: succeeded.map((entry) => entry.adapter.id),
    freshFacts: result.facts,
    freshBalances: balances,
  });
  const counts = {
    matched: result.matched,
    matchedLocal: result.matchedLocal,
    unmatchedOffice: result.unmatchedOffice,
    unmatchedName: result.unmatchedName,
    ambiguous: result.ambiguous,
    conflicts: result.conflicts.length,
  };
  ctx.log.info('finance.done', {
    adapter: succeeded.map((entry) => entry.adapter.id).join(','),
    state,
    balances: balances.length,
    ...(registered.length > 1 ? { perSource } : {}),
    ...counts,
  });
  return {
    facts: [...result.facts, ...carried],
    conflicts: result.conflicts,
    checks: [
      editionResult,
      ...allSkippedChecks,
      { name: `${FINANCE_BALANCES_CHECK}:${state}`, passed: true, detail: JSON.stringify(counts) },
    ],
    datasets,
  };
}

/** Stage 7's money step with the FEC files and the legislators file. */
export const s07Money: StageModule = makeS07Money();

/** `money --due`: the finance states inside a report deadline window, with no FEC step. */
export const s07MoneyDue: StageModule = makeS07Money({ ...DEFAULT_DEPS, due: true });

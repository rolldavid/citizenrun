// PIPE-records-executive (DL-S17): stage `s13-records-executive`, run by `records-executive
// --scope <US|ST,...|all> [--daily] [--checks-only]`. Scope `US` reads the President's bill actions
// (BILLSTATUS), executive orders (the Federal Register) and the Vice President's tie-breaking
// votes (the Senate roll-call XML); a state reads its governor's bill actions (the Open States
// dump), its governor's executive orders (the governor's own list, where a feed is registered), its
// sheriffs' 287(g) agreements (ICE's list) and its mayors' and county executives' vetoes
// (Legistar). One scope is one part. A source that fails, or that a run does not read, keeps its
// rows of the last complete part, each with the holder on its date resolved again against the
// newest full bundle (R1) and its own `checked_at`; a daily run never drops the month's rows.
// `--checks-only` asks ICE's list and each Legistar client's veto matters whether they changed,
// reads the governor's orders of the lookback, and writes a part only where a source changed its
// rows. No money row is read; logs carry counts only.
import { STATE_CODES } from '@citizenrun/shared';
import { parseExecutiveActionKey, parseRollCallKey, rollCallKey } from '@citizenrun/shared/record';
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { LegistarClientsFile } from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import { StageOutputMismatchError } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { DatasetUnavailableError } from '../sources/dataset.ts';
import {
  EXECUTIVE_ORDERS_SINCE,
  dailyWindow,
  readExecutiveOrders,
} from '../sources/federal-register.ts';
import type { ExecutiveOrdersRead, OrdersWindow } from '../sources/federal-register.ts';
import {
  WHITEHOUSE_SOURCE_ID,
  readWhiteHouseFeed,
  writeWhiteHouseSnapshot,
} from '../sources/whitehouse-feed.ts';
import type { WhiteHouseFeedRead } from '../sources/whitehouse-feed.ts';
import { PRESENTED_TYPES, loadBillPresidentActions } from '../sources/govinfo.ts';
import { IceAgencyFileError, readIceAgencies } from '../sources/ice-287g.ts';
import type { IceAgency, IceRead } from '../sources/ice-287g.ts';
import {
  LegistarError,
  LegistarRequestError,
  listMatterStatuses,
  listMattersByStatus,
} from '../sources/legistar.ts';
import { DumpNotFound, locateDump } from '../sources/openstates-dump/locate.ts';
import { openDumpTables } from '../sources/openstates-dump/source.ts';
import { readSenateTieBreakers } from '../sources/senate-lis.ts';
import type { SenateTieBreakersRead } from '../sources/senate-lis.ts';
import { readWiVetoMessages, wiVetoMessagesToStateActions } from '../sources/wi-veto-messages.ts';
import type { WiVetoMessagesRead } from '../sources/wi-veto-messages.ts';
import { congressesInWindow } from '../sources/voteview.ts';
import { appendAll } from '../lib/arrays.ts';
import { buildSheriffAgreements } from './executive-287g.ts';
import {
  buildFederalExecutive,
  isPendingWhiteHouseOrderRow,
  isSupersededPendingOrder,
  isVicePresidentTieBreaker,
  tieBreakerCandidates,
} from './executive-federal.ts';
import type {
  FederalBillStatusInput,
  FederalTieBreakersInput,
  FederalWhiteHouseInput,
} from './executive-federal.ts';
import {
  buildExecutiveOutput,
  findOffices,
  loadHolderIndex,
  mergeExecutiveOutputs,
} from './executive-holders.ts';
import type { HolderIndex } from './executive-holders.ts';
import { latestExecutiveOutput, writeExecutiveOutput, EXECUTIVE_STAGE } from './executive-io.ts';
import type { LatestExecutiveOutput } from './executive-io.ts';
import { buildLocalExecutive, placeVetoClients } from './executive-local.ts';
import type { LocalVetoRead } from './executive-local.ts';
import {
  executiveActionsFromBillActions,
  governorOfficeKey,
  readStateExecutiveInputs,
} from './executive-states.ts';
import type { StateExecutiveInputs, StateExecutiveRead } from './executive-states.ts';
import { readDailyExecutiveActions } from './openstates-daily.ts';
import type {
  ExecutiveDraft,
  ExecutiveOutput,
  ExecutiveReport,
  ExecutiveRow,
  HolderConflictEntry,
} from './executive-types.ts';
import { readRecordsRows } from './io.ts';
import {
  REGULATORY_FEEDS,
  REGULATORY_FROM,
  buildCountyExecutiveVetoes,
  buildRegulatoryOutput,
  countyExecutiveView,
  readRegulatoryFeeds,
} from './regulatory.ts';
import type { FeedRead } from './regulatory.ts';
import { RECORDS_INGEST_FILES } from './rows.ts';

/** The state scopes of `--scope all`: the 50 states and DC, in the rules table's order. */
export const EXECUTIVE_STATE_SCOPES: readonly string[] = STATE_CODES.slice(0, 51);
/** Every scope `--scope all` runs: `US`, then each state scope. */
export const EXECUTIVE_SCOPES: readonly string[] = ['US', ...EXECUTIVE_STATE_SCOPES];

/**
 * The governors' executive order feeds. The other regulatory feeds (utility commissions' orders,
 * attorneys general's opinions and releases) have no T-executive_actions kind and are not read here.
 */
export const GOVERNOR_ORDER_FEEDS = REGULATORY_FEEDS.filter(
  (feed) => feed.family === 'governor_executive_order',
);

/** A daily or checks run reads the governor's orders dated this many days before its last part. */
export const GOVERNOR_ORDERS_LOOKBACK_DAYS = 31;

/** Maximum unchecked Senate tied roll calls read in one run, newest first. */
export const SENATE_TIE_CHECKS_PER_RUN = 20;

/** The office types of the national acts (data/office-types.yaml). */
export const PRESIDENT_OFFICE_TYPE = 'us-president';
export const VICE_PRESIDENT_OFFICE_TYPE = 'us-vice-president';

/** `pipeline-state/records/executive-checks.json`: the validators `--checks-only` compares. */
export const EXECUTIVE_CHECKS_KEY = `${RECORDS_PREFIXES.state}executive-checks.json`;

export const ExecutiveChecksSchema = z.strictObject({
  /** The ICE workbook as last read whole. */
  ice: z
    .strictObject({
      etag: z.string().max(400).nullable(),
      last_modified: z.string().max(200).nullable(),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .nullable(),
  /** Each Legistar client's last read or check of its veto matters. */
  legistar: z.record(
    z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    z.strictObject({ checked_at: z.iso.datetime() }),
  ),
  /** Senate tied roll-call keys already read and confirmed to have no Vice President tie-breaker. */
  checked_ties: z.array(z.string()).default([]),
});
export type ExecutiveChecks = z.infer<typeof ExecutiveChecksSchema>;

const EMPTY_CHECKS: ExecutiveChecks = { ice: null, legistar: {}, checked_ties: [] };

/** No `us-president` or `us-vice-president` office, or several, in the newest full bundle. */
export class ExecutiveOfficeMissingError extends Error {
  override readonly name = 'ExecutiveOfficeMissingError';
}

/** A Senate roll call as the tie-breaker read picks it: its key and its yeas and nays. */
export type SenateTally = { readonly key: string; readonly yeas: number; readonly nays: number };

/** Every outside read the stage makes; tests give fakes, the command the real readers. */
export type ExecutiveReaders = {
  readonly holders: (ctx: RunContext) => Promise<HolderIndex>;
  /** Every presented bill with a presidential act, of the window's Congresses; throws DatasetUnavailableError. */
  readonly billStatus: (ctx: RunContext) => Promise<FederalBillStatusInput>;
  readonly orders: (ctx: RunContext, window: OrdersWindow) => Promise<ExecutiveOrdersRead>;
  /** White House presidential actions RSS feed (orders, memoranda, proclamations, nominations). */
  readonly whiteHouseFeed?: (ctx: RunContext) => Promise<WhiteHouseFeedRead>;
  /** The Senate roll calls of the Congress ingest's newest output. */
  readonly senateTallies: (ctx: RunContext) => Promise<readonly SenateTally[]>;
  readonly tieBreakers: (
    ctx: RunContext,
    keys: readonly string[],
  ) => Promise<SenateTieBreakersRead>;
  /** The governors' inputs of `states` from the newest dump; null when no dump can be read. */
  readonly stateActions: (
    ctx: RunContext,
    states: ReadonlySet<string>,
  ) => Promise<StateExecutiveRead | null>;
  /** Daily changed-bill executive actions for one state (captured from daily Open States API reads). */
  readonly dailyStateActions?: (
    ctx: RunContext,
    state: string,
  ) => Promise<StateExecutiveInputs | null>;
  /** Wisconsin Legislature daily veto messages RSS feed (`docs.legis.wisconsin.gov`). */
  readonly wiVetoMessages?: (ctx: RunContext, sessionYear: number) => Promise<WiVetoMessagesRead>;
  readonly ice: (
    ctx: RunContext,
    conditional: { readonly etag: string | null; readonly lastModified: string | null } | null,
  ) => Promise<IceRead>;
  readonly legistarClients: () => LegistarClientsFile;
  readonly localVetoes: (
    ctx: RunContext,
    input: {
      readonly scope: string;
      readonly index: HolderIndex;
      readonly clients: LegistarClientsFile;
    },
  ) => Promise<{ output: ExecutiveOutput; read: LocalVetoRead }>;
  /** The county executives' vetoes of the clients given, read as the mayors' are. */
  readonly countyVetoes: (
    ctx: RunContext,
    input: {
      readonly scope: string;
      readonly index: HolderIndex;
      readonly clients: LegistarClientsFile;
    },
  ) => Promise<{ output: ExecutiveOutput; read: LocalVetoRead }>;
  /** The scope's governor's executive orders dated `from` on, one read a feed; [] with no feed. */
  readonly governorOrders: (ctx: RunContext, scope: string, from: string) => Promise<FeedRead[]>;
  /** True when a client's veto matters changed since `since`; throws what the reads answered. */
  readonly legistarChanged: (
    ctx: RunContext,
    client: string,
    statusNames: readonly string[],
    since: string,
  ) => Promise<boolean>;
};

const SenateTallyRowSchema = z.looseObject({
  source_key: z.string(),
  yes_count: z.int().min(0),
  no_count: z.int().min(0),
});

/** The window's presidential acts: every Congress from the 118th, each presented type's status zip. */
export async function readFederalBillStatus(ctx: RunContext): Promise<FederalBillStatusInput> {
  const bills: FederalBillStatusInput['bills'][number][] = [];
  const counts: Record<string, number> = {};
  for (const congress of congressesInWindow(ctx.today)) {
    for (const type of PRESENTED_TYPES) {
      const group = await loadBillPresidentActions(ctx, congress, type);
      appendAll(bills, group.bills);
      for (const [name, count] of Object.entries(group.counts)) {
        counts[name] = (counts[name] ?? 0) + count;
      }
    }
  }
  return { bills, counts };
}

/** The governors' inputs of the newest dump, read once by byte range; null when it cannot be read. */
async function readDumpStates(
  ctx: RunContext,
  states: ReadonlySet<string>,
): Promise<StateExecutiveRead | null> {
  let tables;
  try {
    tables = await openDumpTables(ctx, await locateDump(ctx));
  } catch (error) {
    if (error instanceof DumpNotFound) {
      ctx.log.warn('records.executive_dump_missing', {});
      return null;
    }
    throw error;
  }
  const bodies = loadRecordsFiles(repoRoot()).bodies ?? [];
  const hosts = new Map<string, string[]>();
  for (const body of bodies) {
    if (body.state === null) continue;
    hosts.set(body.state, [...(hosts.get(body.state) ?? []), ...body.official_hosts]);
  }
  return readStateExecutiveInputs(tables, {
    states,
    officialHosts: (state) => hosts.get(state) ?? [],
  });
}

/** True when a client's matters in its verified veto statuses changed at or after `since`. */
async function legistarVetoesChanged(
  ctx: RunContext,
  client: string,
  statusNames: readonly string[],
  since: string,
): Promise<boolean> {
  const names = new Set(statusNames);
  const statuses = await listMatterStatuses(ctx, client);
  const ids = statuses.filter((status) => names.has(status.name.trim())).map((s) => s.id);
  // A verified status that is gone is a change: the read reports it.
  if (ids.length === 0) return true;
  return (await listMattersByStatus(ctx, client, ids, since)).length > 0;
}

/** The repository's readers: every request goes through the fetcher (D-796). */
export function defaultExecutiveReaders(): ExecutiveReaders {
  return {
    holders: loadHolderIndex,
    billStatus: readFederalBillStatus,
    orders: readExecutiveOrders,
    whiteHouseFeed: readWhiteHouseFeed,
    async senateTallies(ctx) {
      const out: SenateTally[] = [];
      for await (const row of readRecordsRows(
        ctx,
        's13-records-congress',
        'US',
        RECORDS_INGEST_FILES.rollCalls,
        SenateTallyRowSchema,
      )) {
        out.push({ key: row.source_key, yeas: row.yes_count, nays: row.no_count });
      }
      return out;
    },
    tieBreakers: readSenateTieBreakers,
    stateActions: readDumpStates,
    async dailyStateActions(ctx, scope) {
      const snapshot = await readDailyExecutiveActions(ctx, scope);
      if (snapshot === null || snapshot.actions.length === 0) return null;
      return {
        bills: new Map(Object.entries(snapshot.bills)),
        actions: snapshot.actions,
      };
    },
    wiVetoMessages: readWiVetoMessages,
    ice: (ctx, conditional) => readIceAgencies(ctx, conditional === null ? {} : { conditional }),
    legistarClients: () => loadRecordsFiles(repoRoot()).legistarClients ?? [],
    localVetoes: buildLocalExecutive,
    countyVetoes: buildCountyExecutiveVetoes,
    governorOrders: (ctx, scope, from) =>
      GOVERNOR_ORDER_FEEDS.some((feed) => feed.state === scope)
        ? readRegulatoryFeeds(ctx, { scope, feeds: GOVERNOR_ORDER_FEEDS, from })
        : Promise.resolve([]),
    legistarChanged: legistarVetoesChanged,
  };
}

/**
 * The first day of the governor's orders a run reads: the window's first day in a full run or with
 * no last part, else the lookback before the day the last part was written.
 */
export function governorOrdersFrom(
  mode: 'full' | 'daily' | 'checks',
  last: { readonly meta: { readonly finished_at: string } } | null,
): string {
  if (mode === 'full' || last === null) return REGULATORY_FROM;
  const day = Date.parse(`${last.meta.finished_at.slice(0, 10)}T00:00:00.000Z`);
  const from = new Date(day - GOVERNOR_ORDERS_LOOKBACK_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return from < REGULATORY_FROM ? REGULATORY_FROM : from;
}

export type RecordsExecutiveOptions = {
  /** The scopes of the run, for the reads made once for all of them (the dump, ICE's list). */
  readonly scopes: readonly string[];
  /** `--daily`: the Federal Register since the last run, the states without the dump. */
  readonly daily: boolean;
  /** `--checks-only`: ICE's list and the Legistar veto matters, by conditional request. */
  readonly checksOnly: boolean;
  readonly readers?: Partial<ExecutiveReaders>;
};

/** The stage module and what its run leaves for the command. */
export type RecordsExecutiveStage = StageModule & {
  /** Each scope's report, written or (in a dry run) built. */
  readonly reports: ReadonlyMap<string, ExecutiveReport>;
  /** The source ids reached in the run, for `notePolls`. */
  readonly polled: ReadonlySet<string>;
  /** Writes the validators the run read (ICE's workbook, the Legistar clients read or checked). */
  commitChecks(ctx: RunContext): Promise<void>;
};

type Family = 'bills' | 'orders' | 'ties' | 'governors' | 'sheriffs' | 'mayors';

/** The family a row of a scope belongs to: which read writes it. */
export function familyOf(row: Pick<ExecutiveRow, 'kind' | 'scope'>): Family {
  if (row.kind === 'executive_order') return 'orders';
  if (row.kind === 'tie_breaking_vote') return 'ties';
  if (row.kind === 'agreement_287g') return 'sheriffs';
  if (row.kind === 'matter_vetoed') return 'mayors';
  return row.scope === 'US' ? 'bills' : 'governors';
}

/** The Legistar client of a mayoral veto row: `legistar:<client>:<matter id>`. */
function clientOf(row: ExecutiveRow): string | null {
  const match = /^legistar:([a-z0-9]+(?:-[a-z0-9]+)*):[0-9]+$/.exec(row.measure_key ?? '');
  return match?.[1] ?? null;
}

/**
 * A row of the last part as the draft it was built from, so the holder rule runs again against
 * the newest full bundle: the name a kept conflict recorded, or the agreed holder's name, stands
 * for the source's named actor. Null when the key no longer parses.
 */
export function draftFromRow(
  row: ExecutiveRow,
  index: HolderIndex,
  conflicts: ReadonlyMap<string, HolderConflictEntry>,
): ExecutiveDraft | null {
  const parsed = parseExecutiveActionKey(row.key);
  if (parsed === null) return null;
  const conflict = conflicts.get(row.key);
  let namedActor: string | null = null;
  if (conflict !== undefined) {
    namedActor = conflict.named;
  } else if (row.holder_basis === 'term_dates_and_source' && row.person_key !== null) {
    namedActor = index.people.get(row.person_key)?.name ?? null;
  }
  return {
    scope: row.scope,
    kind: row.kind,
    ref: parsed.ref,
    officeKey: row.office_key,
    namedActor,
    measureKey: row.measure_key,
    identifier: row.identifier,
    title: row.title,
    date: row.action_date,
    actionText: row.action_text,
    number: row.number,
    agreementModel: row.agreement_model,
    sourceUrl: row.source_url,
    documentUrl: row.document_url,
  };
}

/**
 * The last part's rows that `keep` accepts and the fresh outputs lack, rebuilt with the holder on
 * their dates, each keeping the `checked_at` it was checked on, as one output.
 */
export function carriedOutput(
  scope: string,
  index: HolderIndex,
  last: LatestExecutiveOutput | null,
  fresh: readonly ExecutiveOutput[],
  keep: (row: ExecutiveRow) => boolean,
  now: Date,
): ExecutiveOutput {
  const written = new Set(fresh.flatMap((output) => output.rows.map((row) => row.key)));
  const rows = (last?.rows ?? []).filter((row) => keep(row) && !written.has(row.key));
  const conflicts = new Map(
    (last?.queues.holderConflicts ?? []).map((entry) => [entry.key, entry] as const),
  );
  const drafts: ExecutiveDraft[] = [];
  for (const row of rows) {
    if (index.offices.size > 0 && !index.offices.has(row.office_key)) continue;
    const draft = draftFromRow(row, index, conflicts);
    if (draft !== null) drafts.push(draft);
  }
  const built = buildExecutiveOutput(index, {
    scope,
    drafts,
    checkedAt: now.toISOString(),
  });
  const checkedAt = new Map(rows.map((row) => [row.key, row.checked_at] as const));
  return {
    ...built,
    rows: built.rows.map((row) => ({
      ...row,
      checked_at: checkedAt.get(row.key) ?? row.checked_at,
    })),
  };
}

/** The rows of two parts are the same acts with the same words and holders, `checked_at` aside. */
export function sameRows(a: readonly ExecutiveRow[], b: readonly ExecutiveRow[]): boolean {
  if (a.length !== b.length) return false;
  const text = (rows: readonly ExecutiveRow[]) =>
    rows
      .map((row) => JSON.stringify({ ...row, checked_at: '' }))
      .sort()
      .join('\n');
  return text(a) === text(b);
}

/** The one office of a type in a scope, or ExecutiveOfficeMissingError. */
function oneOffice(index: HolderIndex, officeTypeId: string): string {
  const keys = findOffices(index, { officeTypeId, state: 'US' });
  const [key] = keys;
  if (keys.length !== 1 || key === undefined) {
    throw new ExecutiveOfficeMissingError(`${String(keys.length)} ${officeTypeId} offices`);
  }
  return key;
}

/** An output with no rows that carries the run's own counters. */
function countersOutput(
  scope: string,
  index: HolderIndex,
  dropped: Readonly<Record<string, number>>,
  now: Date,
): ExecutiveOutput {
  return buildExecutiveOutput(index, { scope, drafts: [], checkedAt: now.toISOString(), dropped });
}

type IceOutcome =
  | {
      readonly kind: 'ok';
      readonly agencies: readonly IceAgency[];
      readonly pageUrl: string;
      readonly changed: boolean;
    }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'failed'; readonly counter: string };

function compareRollCallNewestFirst(a: string, b: string): number {
  const pa = parseRollCallKey(a);
  const pb = parseRollCallKey(b);
  if (pa !== null && pa.source === 'congress' && pb !== null && pb.source === 'congress') {
    return pb.congress - pa.congress || pb.session - pa.session || pb.number - pa.number;
  }
  return b.localeCompare(a);
}

/** A promise made once and shared by every scope of the run. */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | null = null;
  return () => (made ??= make());
}

/**
 * The stage module of `records-executive`. Each scope's part is written by the runner's writer
 * (A3's files, `_meta.json` last); a scope with nothing to write is skipped and keeps its last part.
 */
export function createRecordsExecutiveStage(opts: RecordsExecutiveOptions): RecordsExecutiveStage {
  const readers: ExecutiveReaders = { ...defaultExecutiveReaders(), ...opts.readers };
  const mode: 'full' | 'daily' | 'checks' = opts.checksOnly
    ? 'checks'
    : opts.daily
      ? 'daily'
      : 'full';
  const reports = new Map<string, ExecutiveReport>();
  const polled = new Set<string>();
  const checkedClients = new Set<string>();
  const checkedTies = new Set<string>();
  const vpBrokenTies = new Set<string>();
  let iceValidators: ExecutiveChecks['ice'] | undefined;
  let runCtx: RunContext | null = null;

  const holders = once(() => readers.holders(runCtx as RunContext));
  const checks = once(async (): Promise<ExecutiveChecks> => {
    const ctx = runCtx as RunContext;
    return (await ctx.bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema)) ?? EMPTY_CHECKS;
  });
  const stateRead = once(async () => {
    const states = new Set(opts.scopes.filter((scope) => scope !== 'US'));
    const read = await readers.stateActions(runCtx as RunContext, states);
    if (read !== null) polled.add('openstates-dump');
    return read;
  });
  const ice = once(async (): Promise<IceOutcome> => {
    const ctx = runCtx as RunContext;
    const stored = mode === 'checks' ? (await checks()).ice : null;
    let read: IceRead;
    try {
      read = await readers.ice(
        ctx,
        stored === null ? null : { etag: stored.etag, lastModified: stored.last_modified },
      );
    } catch (error) {
      if (!(error instanceof IceAgencyFileError)) throw error;
      return { kind: 'failed', counter: 'ice_file_invalid' };
    }
    if (read.kind === 'not_modified') {
      polled.add('ice-287g');
      return { kind: 'unchanged' };
    }
    if (read.kind !== 'ok') {
      ctx.log.warn('records.executive_ice_unread', { reason: read.kind });
      return { kind: 'failed', counter: `ice_${read.kind}` };
    }
    polled.add('ice-287g');
    iceValidators = {
      etag: read.file.etag,
      last_modified: read.file.lastModified,
      sha256: read.file.sha256,
    };
    const changed = stored === null || stored.sha256 !== read.file.sha256;
    if (mode === 'checks' && !changed) return { kind: 'unchanged' };
    return { kind: 'ok', agencies: read.agencies, pageUrl: read.pageUrl, changed };
  });

  async function lastPart(ctx: RunContext, scope: string): Promise<LatestExecutiveOutput | null> {
    try {
      return await latestExecutiveOutput(ctx, scope);
    } catch (error) {
      if (!(error instanceof StageOutputMismatchError)) throw error;
      ctx.log.warn('records.executive_last_part_unreadable', { scope });
      return null;
    }
  }

  async function federal(
    ctx: RunContext,
    index: HolderIndex,
    last: LatestExecutiveOutput | null,
  ): Promise<ExecutiveOutput> {
    const presidentOfficeKey = oneOffice(index, PRESIDENT_OFFICE_TYPE);
    const vicePresidentOfficeKey = oneOffice(index, VICE_PRESIDENT_OFFICE_TYPE);
    let billStatus: FederalBillStatusInput;
    let billsRead = true;
    try {
      billStatus = await readers.billStatus(ctx);
      polled.add('govinfo-billstatus');
    } catch (error) {
      if (!(error instanceof DatasetUnavailableError)) throw error;
      billsRead = false;
      billStatus = { bills: [], counts: { billstatus_unavailable: 1 } };
    }
    const since = mode === 'daily' && last !== null ? last.meta.finished_at.slice(0, 10) : null;
    const window: OrdersWindow =
      since === null ? { signedSince: EXECUTIVE_ORDERS_SINCE } : dailyWindow(since);
    const orders = await readers.orders(ctx, window);
    if (orders.status === 'ok') polled.add('federal-register-eo');
    let whiteHouseFeed: FederalWhiteHouseInput | undefined;
    if (
      readers.whiteHouseFeed !== undefined &&
      (opts.readers === undefined || opts.readers.whiteHouseFeed !== undefined)
    ) {
      const wh = await readers.whiteHouseFeed(ctx);
      if (wh.status === 'ok') {
        polled.add(WHITEHOUSE_SOURCE_ID);
        await writeWhiteHouseSnapshot(ctx, wh.actions);
        whiteHouseFeed = wh;
      } else if (opts.readers?.whiteHouseFeed !== undefined) {
        whiteHouseFeed = wh;
      }
    }
    const carriedOfficialOrders = (last?.rows ?? [])
      .filter((row) => row.kind === 'executive_order' && !isPendingWhiteHouseOrderRow(row))
      .map((row) => ({ title: row.title, signingDate: row.action_date }));
    const storedChecks = await checks();
    const alreadyChecked = new Set<string>(storedChecks.checked_ties);
    for (const row of last?.rows ?? []) {
      if (familyOf(row) === 'ties') {
        const parsed = parseExecutiveActionKey(row.key);
        if (parsed !== null) {
          alreadyChecked.add(parsed.ref);
          vpBrokenTies.add(parsed.ref);
        }
      }
    }
    const candidates = tieBreakerCandidates(await readers.senateTallies(ctx));
    const unchecked = candidates
      .filter((key) => !alreadyChecked.has(key))
      .sort(compareRollCallNewestFirst)
      .slice(0, SENATE_TIE_CHECKS_PER_RUN);
    const ties: FederalTieBreakersInput =
      unchecked.length === 0
        ? { status: 'ok', tieBreakers: [] }
        : await readers.tieBreakers(ctx, unchecked);
    const readTies = ties.tieBreakers ?? [];
    const vpKeysInRun = new Set<string>();
    const nonVpReadKeys = new Set<string>();
    for (const tie of readTies) {
      const key = rollCallKey({
        chamber: 'senate',
        congress: tie.congress,
        session: tie.session,
        number: tie.voteNumber,
      });
      if (isVicePresidentTieBreaker(tie)) {
        vpKeysInRun.add(key);
        vpBrokenTies.add(key);
      } else {
        nonVpReadKeys.add(key);
      }
    }
    if (ties.status === 'ok') {
      polled.add('senate-lis-votes');
      if (unchecked.length > 0) {
        if ((ties.unavailable ?? 0) === 0) {
          for (const key of unchecked) {
            if (!vpKeysInRun.has(key)) checkedTies.add(key);
          }
        } else {
          for (const key of nonVpReadKeys) checkedTies.add(key);
        }
      }
    } else {
      // Keep every tie confirmed to have no Vice President vote before a refusal so later runs
      // resume from the refused roll call instead of restarting from scratch.
      for (const key of nonVpReadKeys) checkedTies.add(key);
    }
    const fresh = buildFederalExecutive({
      billStatus,
      orders,
      ...(whiteHouseFeed !== undefined ? { whiteHouseFeed } : {}),
      knownOrders: carriedOfficialOrders,
      tieBreakers: ties,
      holders: index,
      presidentOfficeKey,
      vicePresidentOfficeKey,
      now: ctx.now,
    });
    const allOfficialOrders = [
      ...carriedOfficialOrders,
      ...fresh.rows
        .filter((row) => row.kind === 'executive_order' && !isPendingWhiteHouseOrderRow(row))
        .map((row) => ({ title: row.title, signingDate: row.action_date })),
    ];
    const keep = (row: ExecutiveRow): boolean => {
      const family = familyOf(row);
      if (family === 'bills') return !billsRead;
      if (family === 'orders') {
        if (isPendingWhiteHouseOrderRow(row)) {
          return !isSupersededPendingOrder(row, allOfficialOrders);
        }
        return orders.status !== 'ok' || since !== null;
      }
      if (family === 'ties') return true;
      return false;
    };
    return mergeExecutiveOutputs('US', [
      fresh,
      carriedOutput('US', index, last, [fresh], keep, ctx.now),
    ]);
  }

  async function state(
    ctx: RunContext,
    scope: string,
    index: HolderIndex,
    last: LatestExecutiveOutput | null,
  ): Promise<ExecutiveOutput | 'unchanged'> {
    const fresh: ExecutiveOutput[] = [];
    const counters: Record<string, number> = {};
    const kept = new Set<Family>();

    // The governors: the month's dump in a full run; a daily run merges fresh executive actions
    // captured from daily Open States changed-bill reads over the carried month rows; a checks run
    // keeps the month's rows. For Wisconsin, also merges daily veto messages from the Legislature
    // RSS feed (`docs.legis.wisconsin.gov`).
    const wiSessionYear = (today: string): number => {
      const year = Number.parseInt(today.slice(0, 4), 10);
      if (!Number.isFinite(year) || year < 2011) return 2025;
      return year % 2 === 0 ? year - 1 : year;
    };
    const mergeWiVetoActions = async (
      bills: Map<string, { identifier: string; title: string; sourceUrl: string | null }>,
      baseActions: readonly StateExecutiveInputs['actions'][number][],
    ): Promise<readonly StateExecutiveInputs['actions'][number][]> => {
      if (
        scope !== 'WI' ||
        readers.wiVetoMessages === undefined ||
        (opts.readers !== undefined && opts.readers.wiVetoMessages === undefined)
      ) {
        return baseActions;
      }
      const wiRead = await readers.wiVetoMessages(ctx, wiSessionYear(ctx.today));
      if (wiRead.status !== 'ok') {
        counters[`wi_veto_messages_${wiRead.status}`] = 1;
        return baseActions;
      }
      polled.add('wi-veto-messages');
      const billIdByIdentifier = new Map<string, string>();
      for (const [billId, bill] of bills) {
        const cleanId = bill.identifier.trim().toUpperCase().replace(/\s+/gu, ' ');
        if (cleanId !== '') {
          billIdByIdentifier.set(cleanId, billId);
          billIdByIdentifier.set(cleanId.replace(/\s+/gu, ''), billId);
        }
      }
      const vetoActions = wiVetoMessagesToStateActions(wiRead.messages, billIdByIdentifier);
      if (vetoActions.length === 0) return baseActions;
      const merged = [...baseActions];
      const existingKeys = new Set(
        baseActions.map(
          (a) => `${a.billId}|${a.date.slice(0, 10)}|${a.classification.slice().sort().join(',')}`,
        ),
      );
      const added: StateExecutiveInputs['actions'][number][] = [];
      for (const action of vetoActions) {
        const dedupeKey = `${action.billId}|${action.date.slice(0, 10)}|${action.classification.slice().sort().join(',')}`;
        if (existingKeys.has(dedupeKey)) continue;
        existingKeys.add(dedupeKey);
        added.push(action);
      }
      appendAll(merged, added);
      return merged;
    };

    if (mode === 'full') {
      const read = await stateRead();
      const office = governorOfficeKey(index, scope);
      if (read === null) {
        kept.add('governors');
        counters['openstates_dump_unavailable'] = 1;
      } else if (office === null) {
        counters['governor_office_missing'] = 1;
      } else {
        const inputs = read.states.get(scope) ?? {
          bills: new Map<string, { identifier: string; title: string; sourceUrl: string | null }>(),
          actions: [],
        };
        const bills = new Map(inputs.bills);
        const actions = await mergeWiVetoActions(bills, inputs.actions);
        fresh.push(
          executiveActionsFromBillActions(
            scope,
            bills,
            actions,
            index,
            office,
            ctx.now.toISOString(),
          ).output,
        );
      }
    } else {
      kept.add('governors');
      if (mode === 'daily') {
        const dailyInputs =
          readers.dailyStateActions !== undefined
            ? await readers.dailyStateActions(ctx, scope)
            : null;
        const bills = new Map<
          string,
          { identifier: string; title: string; sourceUrl: string | null }
        >(dailyInputs?.bills ?? []);
        // Also allow Wisconsin veto messages to match bills already present in the last part.
        if (scope === 'WI' && last !== null) {
          for (const row of last.rows) {
            if (
              row.measure_key !== null &&
              row.measure_key.startsWith('openstates:') &&
              row.identifier !== null
            ) {
              const billId = `ocd-bill/${row.measure_key.slice('openstates:'.length)}`;
              if (!bills.has(billId)) {
                bills.set(billId, {
                  identifier: row.identifier,
                  title: row.title,
                  sourceUrl: row.source_url,
                });
              }
            }
          }
        }
        const actions = await mergeWiVetoActions(bills, dailyInputs?.actions ?? []);
        if (actions.length > 0) {
          const office = governorOfficeKey(index, scope);
          if (office === null) {
            counters['governor_office_missing'] = 1;
          } else {
            fresh.push(
              executiveActionsFromBillActions(
                scope,
                bills,
                actions,
                index,
                office,
                ctx.now.toISOString(),
              ).output,
            );
          }
        }
      }
    }

    // The governor's executive orders from the governor's own list: a full run reads back to the
    // window's first day, a daily or checks run the lookback and keeps the last part's other
    // orders, and a feed whose read stopped keeps them all.
    if (mode !== 'full') kept.add('orders');
    const orderReads = await readers.governorOrders(ctx, scope, governorOrdersFrom(mode, last));
    let ordersRead = 0;
    if (orderReads.length > 0) {
      const built = buildRegulatoryOutput(index, {
        scope,
        reads: orderReads,
        checkedAt: ctx.now.toISOString(),
      });
      fresh.push(built.executive);
      ordersRead = built.executive.rows.length;
      for (const read of orderReads) {
        if (read.stop === 'done') polled.add(read.feed.id);
        else kept.add('orders');
      }
    }

    // The sheriffs: ICE's list, read once for the run.
    const list = await ice();
    if (list.kind === 'ok') {
      fresh.push(
        buildSheriffAgreements({
          scope,
          agencies: list.agencies,
          holders: index,
          sourceUrl: list.pageUrl,
          now: ctx.now,
        }),
      );
    } else {
      kept.add('sheriffs');
      if (list.kind === 'failed') counters[list.counter] = 1;
    }

    // The mayors and the county executives: every client of the state with the key, or in a
    // checks run those whose veto matters changed. A client whose jurisdiction has no mayor office
    // is read again at its county's executive office.
    let clients = readers.legistarClients();
    if (mode === 'checks') {
      const changed = await changedClients(ctx, scope, index, clients);
      clients = clients.filter((entry) => changed.has(entry.client));
    }
    const done = new Set<string>();
    if (clients.some((entry) => entry.executive_actions !== undefined)) {
      const local = await readers.localVetoes(ctx, { scope, index, clients });
      fresh.push(local.output);
      const reads = [local.read];
      const noMayor = new Set(placeVetoClients(index, clients).noMayor.map((e) => e.client));
      const countyClients = clients.filter((entry) => noMayor.has(entry.client));
      if (countyClients.length > 0) {
        const county = await readers.countyVetoes(ctx, { scope, index, clients: countyClients });
        fresh.push(county.output);
        reads.push(county.read);
      }
      for (const read of reads) {
        for (const client of read.done) {
          done.add(client);
          checkedClients.add(client);
        }
        if (read.done.length > 0) polled.add('legistar');
      }
    }

    if (
      mode === 'checks' &&
      list.kind !== 'ok' &&
      done.size === 0 &&
      ordersRead === 0 &&
      (last === null || last.rows.length === 0)
    ) {
      return 'unchanged';
    }
    const keep = (row: ExecutiveRow): boolean => {
      const family = familyOf(row);
      if (family === 'mayors') {
        const client = clientOf(row);
        return client !== null && !done.has(client);
      }
      return kept.has(family);
    };
    const merged = mergeExecutiveOutputs(scope, [
      ...fresh,
      countersOutput(scope, index, counters, ctx.now),
      carriedOutput(scope, index, last, fresh, keep, ctx.now),
    ]);
    if (mode === 'checks' && sameRows(merged.rows, last?.rows ?? [])) {
      return 'unchanged';
    }
    return merged;
  }

  /** The state's placed clients whose veto matters changed since their last read or check. */
  async function changedClients(
    ctx: RunContext,
    scope: string,
    index: HolderIndex,
    clients: LegistarClientsFile,
  ): Promise<Set<string>> {
    const stored = (await checks()).legistar;
    const out = new Set<string>();
    // A county client is placed at its county's executive office, a city client at its mayor's.
    const placements = [
      ...placeVetoClients(index, clients).placed,
      ...placeVetoClients(countyExecutiveView(index), clients).placed,
    ];
    for (const placed of placements) {
      if (placed.state !== scope) continue;
      const since = stored[placed.client]?.checked_at ?? null;
      if (since === null) {
        out.add(placed.client);
        continue;
      }
      try {
        if (
          await readers.legistarChanged(ctx, placed.client, placed.config.veto_status_names, since)
        ) {
          out.add(placed.client);
        } else {
          checkedClients.add(placed.client);
          polled.add('legistar');
        }
      } catch (error) {
        if (!(error instanceof LegistarError) && !(error instanceof LegistarRequestError)) {
          throw error;
        }
        ctx.log.warn('records.executive_legistar_unchecked', { reason: error.name });
      }
    }
    return out;
  }

  return {
    id: EXECUTIVE_STAGE,
    milestone: 15,
    blockingChecks: [],
    reports,
    polled,
    states: () => Promise.resolve(EXECUTIVE_SCOPES),
    async run(ctx, scope, stageOpts): Promise<StageResult> {
      runCtx ??= ctx;
      if (scope === 'US' && mode === 'checks') {
        return { skipped: true, files: [], checks: [], datasets: {} };
      }
      const index = await holders();
      const last = await lastPart(ctx, scope);
      let output: ExecutiveOutput | 'unchanged';
      try {
        output =
          scope === 'US' ? await federal(ctx, index, last) : await state(ctx, scope, index, last);
      } catch (error) {
        if (!(error instanceof ExecutiveOfficeMissingError)) throw error;
        // No row can name an office the full bundle lacks: the last part stays.
        ctx.log.warn('records.executive_office_missing', { scope });
        return { skipped: true, files: [], checks: [], datasets: {} };
      }
      if (output === 'unchanged') {
        return { skipped: true, files: [], checks: [], datasets: {} };
      }
      const files = await writeExecutiveOutput(
        stageOpts.out,
        scope,
        output.rows,
        output.queues,
        output.report,
      );
      reports.set(scope, output.report);
      ctx.log.info('records.executive_scope', {
        scope,
        rows: output.report.rows,
        holderConflicts: output.report.holder_conflicts,
        agenciesUnmatched: output.report.agencies_unmatched,
      });
      return { files, checks: [], datasets: {} };
    },
    async commitChecks(ctx) {
      const current = runCtx === null ? EMPTY_CHECKS : await checks();
      const legistar = { ...current.legistar };
      for (const client of [...checkedClients].sort()) {
        legistar[client] = { checked_at: ctx.now.toISOString() };
      }
      const allCheckedTies = new Set<string>([...current.checked_ties, ...checkedTies]);
      for (const key of vpBrokenTies) allCheckedTies.delete(key);
      const next: ExecutiveChecks = {
        ice: iceValidators === undefined ? current.ice : iceValidators,
        legistar,
        checked_ties: [...allCheckedTies].sort(),
      };
      await ctx.bucket.putJson(EXECUTIVE_CHECKS_KEY, next, ExecutiveChecksSchema);
    },
  };
}

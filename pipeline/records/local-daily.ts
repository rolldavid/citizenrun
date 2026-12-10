// `records-local --daily` (PIPE-records-legistar, daily; D-945 item 1): on each weekday UTC, the
// Legistar events every listed client changed since its cursor, and the event-only ingest of those
// whose items carry recorded votes; then the change events of `minutes` and `agenda` pages the
// daily crawl wrote since the last run, per state, for the run report. Saturday is the weekly
// local run's day, which takes the host's whole daily share (PIPE-fetch): nothing runs.
import { IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { readChangeEvents } from '../crawl/change-events.ts';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { FetchRequest, Fetcher } from '../lib/fetch/types.ts';
import type { RunContext, StateCode } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { LEGISTAR_HOST, LegistarError, legistarEvents } from '../sources/legistar.ts';
import type { LegistarEvent } from '../sources/legistar.ts';

/** The run's request budget on `webapi.legistar.com` (PIPE-records-legistar, daily). */
export const LOCAL_DAILY_BUDGET = 1500;

/** A client with no cursor yet reads the events changed in this many days before the run. */
export const LOCAL_DAILY_FIRST_DAYS = 7;

const DAY_MS = 86_400_000;
const SATURDAY = 6;
const CLIENT = /^[a-z0-9][a-z0-9-]{0,62}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DIGITS = /^[0-9]{1,15}$/;

/** `pipeline-state/records/legistar-daily-cursor.json`. */
export const LOCAL_DAILY_CURSOR_KEY = `${RECORDS_PREFIXES.state}legistar-daily-cursor.json`;

/**
 * The daily pass's state: per client, the start instant of the last run whose pass over that
 * client completed (its next run reads the events changed at or after it); and the instant
 * through which the minutes and agenda change events were counted. No name and no vote value.
 */
export const LocalDailyCursorSchema = z.strictObject({
  version: z.literal(1),
  clients: z.record(z.string().regex(CLIENT), IsoInstantSchema),
  changes_through: IsoInstantSchema.nullable(),
});
export type LocalDailyCursor = z.infer<typeof LocalDailyCursorSchema>;

// --- the local votes module (the PIPE-records-legistar adapter, imported when present) ---

/** A client of the daily pass, from the local client list, in body `sort` order. */
export type LocalDailyClient = {
  /** The client name of the Legistar URLs and the client list's key. */
  readonly slug: string;
  readonly state: StateCode;
  /** The client's main body; null reads the events of every body. */
  readonly bodyId: string | null;
  /** The start of the body's window, `YYYY-MM-DD`: no event dated before it is read. */
  readonly from: string;
};

/** What the adapter read of one event: its items, and how many carry recorded votes. */
export type LocalEventRead = {
  readonly items: number;
  /** Items whose votes hold a `yes` or a `no` (an attendance roll call or a voice vote is not one). */
  readonly votedItems: number;
};

/**
 * The entry the local adapter (PIPE-records-legistar) exports as `localDailyVotes` from
 * `pipeline/records/local.ts`. `readEvent` makes the reads of one event (its items and
 * their votes) through `ctx.fetcher`; `ingestEvent` writes that event's rows into the state's local
 * output from what `readEvent` returned, and is called only when `votedItems` is above 0.
 */
export type LocalVotesModule<R extends LocalEventRead = LocalEventRead> = {
  clients(ctx: RunContext): Promise<readonly LocalDailyClient[]>;
  readEvent(ctx: RunContext, client: LocalDailyClient, event: LegistarEvent): Promise<R>;
  ingestEvent(
    ctx: RunContext,
    client: LocalDailyClient,
    event: LegistarEvent,
    read: R,
  ): Promise<{ readonly rollCalls: number }>;
};

/** Why the votes part did not run. */
export type LocalVotesUnavailable = 'module_missing' | 'entry_missing';

const LOCAL_MODULE = new URL('./local.ts', import.meta.url).href;

function isLocalVotesModule(value: unknown): value is LocalVotesModule {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>; // a module's export, read by key
  return (
    typeof entry['clients'] === 'function' &&
    typeof entry['readEvent'] === 'function' &&
    typeof entry['ingestEvent'] === 'function'
  );
}

function isModuleNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  if (code === 'ERR_MODULE_NOT_FOUND') {
    return true;
  }
  const message = error instanceof Error ? error.message : '';
  return /Cannot find module|Failed to load url|Does the file exist/.test(message);
}

/**
 * The local votes adapter, when `pipeline/records/local.ts` exists and exports
 * `localDailyVotes`; otherwise why not. `specifier` is for tests.
 */
export async function loadLocalVotesModule(
  specifier: string = LOCAL_MODULE,
): Promise<LocalVotesModule | LocalVotesUnavailable> {
  let loaded: unknown;
  try {
    loaded = await import(specifier);
  } catch (error) {
    if (isModuleNotFound(error)) {
      return 'module_missing';
    }
    throw error;
  }
  const entry =
    typeof loaded === 'object' && loaded !== null
      ? (loaded as Record<string, unknown>)['localDailyVotes'] // a module namespace, read by key
      : undefined;
  return isLocalVotesModule(entry) ? entry : 'entry_missing';
}

// --- the request budget ---

/** The run's requests to the Legistar host are spent. */
export class LocalDailyBudgetSpent extends Error {
  override readonly name = 'LocalDailyBudgetSpent';
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The fetcher with a count of the requests to the Legistar host: a request past `budget` throws
 * `LocalDailyBudgetSpent` and is never sent. Requests to other hosts pass uncounted.
 */
function budgetedFetcher(inner: Fetcher, budget: number): { fetcher: Fetcher; used: () => number } {
  let used = 0;
  const spend = (req: FetchRequest): void => {
    if (hostOf(req.url) !== LEGISTAR_HOST) {
      return;
    }
    if (used >= budget) {
      throw new LocalDailyBudgetSpent('the run has spent its Legistar request budget');
    }
    used += 1;
  };
  return {
    used: () => used,
    fetcher: {
      fetch(req) {
        spend(req);
        return inner.fetch(req);
      },
      download(req, key) {
        spend(req);
        return inner.download(req, key);
      },
      stream(req, consume) {
        spend(req);
        return inner.stream(req, consume);
      },
    },
  };
}

// --- the report ---

const ClientOutcomeSchema = z.enum(['done', 'failed', 'stopped', 'not_reached']);

const ClientReportSchema = z.strictObject({
  client: z.string().regex(CLIENT),
  state: StateCodeSchema,
  outcome: ClientOutcomeSchema,
  /** For `failed` and `stopped`: the API's answer or the fetcher's refusal. */
  reason: z.string().max(80).nullable(),
  events_changed: z.int().min(0),
  events_read: z.int().min(0),
  events_with_votes: z.int().min(0),
  events_ingested: z.int().min(0),
  roll_calls: z.int().min(0),
});
export type LocalDailyClientReport = z.infer<typeof ClientReportSchema>;

const VotesReportSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('not_available'),
    reason: z.enum(['module_missing', 'entry_missing']),
  }),
  z.strictObject({
    /** `done`: every client was read; `budget`: the run's budget or the day's count ran out;
     * `host_stopped`: the fetcher stopped the host (a block, a challenge, a refusal). */
    status: z.enum(['done', 'budget', 'host_stopped']),
    requests: z.int().min(0),
    budget: z.int().min(1),
    clients: z.array(ClientReportSchema),
  }),
]);

const ChangeCountsSchema = z.strictObject({
  state: StateCodeSchema,
  minutes: z.int().min(0),
  agenda: z.int().min(0),
  hosts: z.array(z.string().min(1)),
});

/** The run report's local part: the votes part and the minutes and agenda changes per state. */
export const LocalDailyReportSchema = z.strictObject({
  run_at: IsoInstantSchema,
  votes: VotesReportSchema,
  changes: z.strictObject({
    /** Change events observed after `since` and at or before `through` are counted. */
    since: IsoInstantSchema,
    through: IsoInstantSchema,
    states: z.array(ChangeCountsSchema),
  }),
});
export type LocalDailyReport = z.infer<typeof LocalDailyReportSchema>;

export type LocalDailyResult =
  | { readonly skipped: 'saturday' }
  | {
      readonly skipped: null;
      readonly report: LocalDailyReport;
      /** The states with an ingested event, in client order: `records-build` runs for each. */
      readonly states: readonly StateCode[];
      /** The cursor file to write once the states' outputs are committed (`commitLocalDaily`). */
      readonly cursor: LocalDailyCursor;
    };

export type LocalDailyOptions = {
  /** The local votes adapter; absent loads it from `pipeline/records/local.ts`. */
  readonly votes?: LocalVotesModule | LocalVotesUnavailable;
  /** Requests to the Legistar host this run may make; the default is `LOCAL_DAILY_BUDGET`. */
  readonly budget?: number;
};

// --- the votes part ---

type Stop = { readonly kind: 'budget' } | { readonly kind: 'host'; readonly reason: string };

/** What an error means for the run: the budget spent, a host stopped, or one client failed. */
function stopOf(
  error: unknown,
): Stop | { readonly kind: 'client'; readonly reason: string } | null {
  if (error instanceof LocalDailyBudgetSpent) {
    return { kind: 'budget' };
  }
  if (!(error instanceof LegistarError)) {
    return null;
  }
  switch (error.reason) {
    case 'daily_cap':
    case 'host_cap':
      return { kind: 'budget' };
    case 'challenge':
    case 'blocked_host':
    case 'election_night':
    case 'election_night_pace':
    case 'not_https':
    case 'retry_later':
    case 'needs_browser':
    case 'local_only':
    case 'terms_unread':
      return { kind: 'host', reason: error.reason };
    case 'answer':
      return { kind: 'client', reason: error.answer.kind };
    case 'invalid_json':
    case 'invalid_shape':
    case 'not_cached':
    case 'not_modified':
    case 'paging_ignored':
      return { kind: 'client', reason: error.reason };
  }
}

function checkClient(client: LocalDailyClient): void {
  if (
    !CLIENT.test(client.slug) ||
    !StateCodeSchema.safeParse(client.state).success ||
    !DATE.test(client.from) ||
    (client.bodyId !== null && !DIGITS.test(client.bodyId))
  ) {
    throw new RangeError(
      'a local daily client has a client name, a state, a window start and a body id',
    );
  }
}

function emptyClient(client: LocalDailyClient): LocalDailyClientReport {
  return {
    client: client.slug,
    state: client.state,
    outcome: 'not_reached',
    reason: null,
    events_changed: 0,
    events_read: 0,
    events_with_votes: 0,
    events_ingested: 0,
    roll_calls: 0,
  };
}

async function votesPart(
  ctx: RunContext,
  now: Date,
  module: LocalVotesModule,
  budget: number,
  previous: LocalDailyCursor['clients'],
): Promise<{
  report: z.infer<typeof VotesReportSchema>;
  states: StateCode[];
  clients: Record<string, string>;
}> {
  const metered = budgetedFetcher(ctx.fetcher, budget);
  const run: RunContext = { ...ctx, fetcher: metered.fetcher };
  const runAt = now.toISOString();
  const firstSince = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
      LOCAL_DAILY_FIRST_DAYS * DAY_MS,
  ).toISOString();
  const list = await module.clients(run);
  list.forEach(checkClient);
  const reports = list.map(emptyClient);
  const cursors: Record<string, string> = { ...previous };
  const states: StateCode[] = [];
  let status: 'done' | 'budget' | 'host_stopped' = 'done';

  for (const [index, client] of list.entries()) {
    const report = reports[index];
    if (report === undefined) {
      continue;
    }
    try {
      const events = await legistarEvents(run, client.slug, {
        bodyId: client.bodyId,
        from: client.from,
        before: null,
        modifiedSince: previous[client.slug] ?? firstSince,
      });
      report.events_changed = events.length;
      for (const event of events) {
        const read = await module.readEvent(run, client, event);
        report.events_read += 1;
        if (read.votedItems <= 0) {
          continue;
        }
        report.events_with_votes += 1;
        const ingested = await module.ingestEvent(run, client, event, read);
        report.events_ingested += 1;
        report.roll_calls += ingested.rollCalls;
        if (!states.includes(client.state)) {
          states.push(client.state);
        }
      }
      report.outcome = 'done';
      cursors[client.slug] = runAt;
    } catch (error) {
      const stop = stopOf(error);
      if (stop === null) {
        throw error;
      }
      if (stop.kind === 'client') {
        report.outcome = 'failed';
        report.reason = stop.reason;
        continue;
      }
      report.outcome = 'stopped';
      report.reason = stop.kind === 'budget' ? 'budget' : stop.reason;
      status = stop.kind === 'budget' ? 'budget' : 'host_stopped';
      break;
    }
  }
  return {
    report: { status, requests: metered.used(), budget, clients: reports },
    states,
    clients: cursors,
  };
}

// --- the minutes and agenda part ---

const COUNTED_KINDS = new Set(['minutes', 'agenda']);

/**
 * The change events of `minutes` and `agenda` pages observed after `since` and at or before
 * `through`, per state (the states in code order, a state with none left out). A page that is
 * gone is not a publication and is not counted.
 */
async function changesPart(
  ctx: RunContext,
  since: string,
  through: string,
): Promise<z.infer<typeof ChangeCountsSchema>[]> {
  const sinceMs = Date.parse(since);
  const throughMs = Date.parse(through);
  const out: z.infer<typeof ChangeCountsSchema>[] = [];
  const codes = PIPELINE_STATES.map((row) => row.code).sort();
  for (const state of codes) {
    let minutes = 0;
    let agenda = 0;
    const hosts = new Set<string>();
    for await (const event of readChangeEvents(ctx, state, since.slice(0, 10))) {
      if (!COUNTED_KINDS.has(event.page_kind) || event.kind === 'gone') {
        continue;
      }
      const at = Date.parse(event.observed_at);
      if (at <= sinceMs || at > throughMs) {
        continue;
      }
      if (event.page_kind === 'minutes') {
        minutes += 1;
      } else {
        agenda += 1;
      }
      hosts.add(event.host);
    }
    if (minutes + agenda > 0) {
      out.push({ state, minutes, agenda, hosts: [...hosts].sort() });
    }
  }
  return out;
}

// --- the run ---

/**
 * One daily local run at `now`. On a Saturday UTC it returns at once, with no request and no read.
 * Otherwise: the votes part when the local adapter is present (`not_available` without it,
 * with no request), then the minutes and agenda changes since the last run. Nothing is written:
 * the caller writes the states' outputs, then the cursor with `commitLocalDaily`.
 */
export async function localDaily(
  ctx: RunContext,
  now: Date,
  opts: LocalDailyOptions = {},
): Promise<LocalDailyResult> {
  if (now.getUTCDay() === SATURDAY) {
    ctx.log.info('records.local_daily_skipped', { reason: 'saturday' });
    return { skipped: 'saturday' };
  }
  const budget = opts.budget ?? LOCAL_DAILY_BUDGET;
  if (!Number.isInteger(budget) || budget < 1 || budget > LOCAL_DAILY_BUDGET) {
    throw new RangeError(`the local daily budget is 1 to ${String(LOCAL_DAILY_BUDGET)} requests`);
  }
  const runAt = now.toISOString();
  const previous = await ctx.bucket.getJson(LOCAL_DAILY_CURSOR_KEY, LocalDailyCursorSchema);
  const module = opts.votes ?? (await loadLocalVotesModule());

  let votes: z.infer<typeof VotesReportSchema>;
  let states: StateCode[] = [];
  let clients: Record<string, string> = { ...(previous?.clients ?? {}) };
  if (typeof module === 'string') {
    votes = { status: 'not_available', reason: module };
  } else {
    const part = await votesPart(ctx, now, module, budget, previous?.clients ?? {});
    votes = part.report;
    states = part.states;
    clients = part.clients;
  }

  const since =
    previous?.changes_through ??
    new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - DAY_MS,
    ).toISOString();
  const changes = await changesPart(ctx, since, runAt);
  const report = LocalDailyReportSchema.parse({
    run_at: runAt,
    votes,
    changes: { since, through: runAt, states: changes },
  });

  ctx.log.info('records.local_daily', {
    votes: votes.status,
    requests: votes.status === 'not_available' ? 0 : votes.requests,
    ingested:
      votes.status === 'not_available'
        ? 0
        : votes.clients.reduce((sum, row) => sum + row.events_ingested, 0),
    states: states.length,
    minutes: changes.reduce((sum, row) => sum + row.minutes, 0),
    agendas: changes.reduce((sum, row) => sum + row.agenda, 0),
  });
  return {
    skipped: null,
    report,
    states,
    cursor: { version: 1, clients, changes_through: runAt },
  };
}

/**
 * Writes the run's cursor file. Called after the states' outputs of the run are committed, never
 * after a failure: a cursor is never newer than the rows it stands for. A Saturday writes nothing.
 */
export async function commitLocalDaily(ctx: RunContext, result: LocalDailyResult): Promise<void> {
  if (result.skipped !== null) {
    return;
  }
  await ctx.bucket.putJson(LOCAL_DAILY_CURSOR_KEY, result.cursor, LocalDailyCursorSchema);
}

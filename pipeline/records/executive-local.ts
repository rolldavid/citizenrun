// PIPE-records-executive for mayors: each mayoral veto recorded in the matter histories of a
// Legistar client whose city has an elected mayor office. Only clients with the `executive_actions`
// key of DATA-records-legistar-clients are read, and only matters in one of the client's verified
// veto statuses; a history row counts only when its action name is one of the client's verified
// veto action names, as written. Each row is tied to the city's `mayor` office; the holder on the
// date comes from the holder rule (R1). Nothing is guessed: a city with no mayor office, or more
// than one, gives no rows and is counted.
import { appendAll } from '../lib/arrays.ts';
import type { Fetcher, FetchRequest } from '../lib/fetch/types.ts';
import type { LegistarClientsFile, LegistarExecutiveActions } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  LegistarError,
  LegistarRequestError,
  legistarMatterUrl,
  listMatterHistories,
  listMatterStatuses,
  listMattersByStatus,
} from '../sources/legistar.ts';
import type { LegistarMatter } from '../sources/legistar.ts';
import { buildExecutiveOutput, findOffices } from './executive-holders.ts';
import type { HolderIndex } from './executive-holders.ts';
import type { ExecutiveDraft, ExecutiveOutput } from './executive-types.ts';

/** The office type a client's vetoes are tied to (data/office-types.yaml). */
export const MAYOR_OFFICE_TYPE = 'mayor';

/** The first day of the window (D-1024): a veto dated before it is counted and not written. */
export const LOCAL_EXECUTIVE_FROM = '2018-01-01';

type ClientEntry = LegistarClientsFile[number];

/** A client with the key, placed at its city's one mayor office. */
export type VetoClient = {
  readonly client: string;
  readonly officeKey: string;
  readonly state: string;
  readonly config: LegistarExecutiveActions;
};

/**
 * Where each client with the `executive_actions` key belongs: `placed` at its city's one `mayor`
 * office (with that office's state); `noMayor` and `severalMayors` by the state of the city's
 * other offices; `unplaced` when the bundle holds no office of the client's jurisdiction at all.
 * Clients without the key are not listed. Sorted by client.
 */
export function placeVetoClients(
  index: HolderIndex,
  clients: LegistarClientsFile,
): {
  placed: VetoClient[];
  noMayor: { client: string; state: string }[];
  severalMayors: { client: string; state: string }[];
  unplaced: string[];
} {
  const out = {
    placed: [] as VetoClient[],
    noMayor: [] as { client: string; state: string }[],
    severalMayors: [] as { client: string; state: string }[],
    unplaced: [] as string[],
  };
  const sorted = [...clients].sort((a, b) =>
    a.client < b.client ? -1 : a.client > b.client ? 1 : 0,
  );
  for (const entry of sorted) {
    const config = entry.executive_actions;
    if (config === undefined) continue;
    const state = stateOf(index, entry);
    if (state === null) {
      out.unplaced.push(entry.client);
      continue;
    }
    const mayors = findOffices(index, { officeTypeId: MAYOR_OFFICE_TYPE, state }).filter(
      (key) => index.offices.get(key)?.jurisdictionKey === entry.jurisdiction,
    );
    const [officeKey] = mayors;
    if (mayors.length === 1 && officeKey !== undefined) {
      out.placed.push({ client: entry.client, officeKey, state, config });
    } else if (mayors.length === 0) {
      out.noMayor.push({ client: entry.client, state });
    } else {
      out.severalMayors.push({ client: entry.client, state });
    }
  }
  return out;
}

/** The state of the client's jurisdiction, from any office of it in the bundle; null when none. */
function stateOf(index: HolderIndex, entry: ClientEntry): string | null {
  const states = new Set<string>();
  for (const office of index.offices.values()) {
    if (office.jurisdictionKey === entry.jurisdiction && office.state !== null) {
      states.add(office.state);
    }
  }
  const [state] = states;
  return states.size === 1 && state !== undefined ? state : null;
}

/** Why the run stopped before every client was read: the budget or the day's count, or the host. */
export type LocalExecutiveStop = 'done' | 'budget' | 'host_refused';

/** What one scope's read gave, before the holder rule. */
export type LocalVetoRead = {
  readonly drafts: readonly ExecutiveDraft[];
  /** Things counted and not written, by counter name (the report's `dropped`). */
  readonly dropped: Readonly<Record<string, number>>;
  /** Clients read whole: their rows are the drafts. */
  readonly done: readonly string[];
  /** Clients whose read failed on an answer of their own: their last good rows stand. */
  readonly failed: readonly string[];
  /** Clients not read, or not read whole, because the run stopped: they wait for the next day. */
  readonly waiting: readonly string[];
  /** Clients of the scope whose city has no `mayor` office in the bundle: no rows, never guessed. */
  readonly noMayorOffice: readonly string[];
  /** Clients of the scope whose city has more than one `mayor` office: no rows, never guessed. */
  readonly severalMayorOffices: readonly string[];
  /** Clients with the key whose jurisdiction the bundle does not place in any state. */
  readonly unplaced: readonly string[];
  /** Requests made to the Legistar host. */
  readonly requests: number;
  readonly stop: LocalExecutiveStop;
};

/** The run's request budget is spent. */
class BudgetSpent extends Error {
  override readonly name = 'BudgetSpent';
}

/** The fetcher with a count; with a budget, a request past it throws `BudgetSpent` unsent. */
function countedFetcher(
  inner: Fetcher,
  budget: number | null,
): { fetcher: Fetcher; used: () => number } {
  let used = 0;
  const spend = (): void => {
    if (budget !== null && used >= budget) {
      throw new BudgetSpent('the run has spent its request budget');
    }
    used += 1;
  };
  return {
    used: () => used,
    fetcher: {
      fetch(req: FetchRequest) {
        spend();
        return inner.fetch(req);
      },
      download(req: FetchRequest, key: string) {
        spend();
        return inner.download(req, key);
      },
      stream(req, consume) {
        spend();
        return inner.stream(req, consume);
      },
    },
  };
}

/** What an error means for the run: stop it, fail the one client, or neither (rethrow). */
function outcomeOf(error: unknown): LocalExecutiveStop | 'client_failed' | null {
  if (error instanceof BudgetSpent) return 'budget';
  if (error instanceof LegistarRequestError) return 'client_failed';
  if (!(error instanceof LegistarError)) return null;
  switch (error.reason) {
    case 'daily_cap':
    case 'host_cap':
      return 'budget';
    case 'blocked_host':
    case 'challenge':
    case 'election_night':
    case 'election_night_pace':
    case 'local_only':
    case 'needs_browser':
    case 'not_https':
    case 'retry_later':
    case 'terms_unread':
      return 'host_refused';
    case 'answer':
    case 'invalid_json':
    case 'invalid_shape':
    case 'not_cached':
    case 'not_modified':
    case 'paging_ignored':
      return 'client_failed';
  }
}

/** One client's drafts and counters; throws what the fetcher or the API answered. */
async function readClient(
  ctx: RunContext,
  scope: string,
  client: VetoClient,
  since: string,
  bump: (name: string) => void,
): Promise<ExecutiveDraft[] | 'no_veto_status'> {
  const statusNames = new Set(client.config.veto_status_names);
  const actionNames = new Set(client.config.veto_action_names);
  const statuses = await listMatterStatuses(ctx, client.client);
  const ids = statuses.filter((status) => statusNames.has(status.name.trim())).map((s) => s.id);
  if (ids.length === 0) return 'no_veto_status';
  const matters = await listMattersByStatus(ctx, client.client, ids, since);
  const drafts: ExecutiveDraft[] = [];
  for (const matter of matters) {
    const history = await listMatterHistories(ctx, client.client, matter.id);
    const vetoes = history.filter((row) => actionNames.has(row.actionName.trim()));
    if (vetoes.length === 0) {
      bump('legistar_matter_without_veto_action');
      continue;
    }
    const title = titleOf(matter);
    if (title === null) {
      bump('legistar_matter_untitled');
      continue;
    }
    const measureKey = `legistar:${client.client}:${matter.id}`;
    for (const row of vetoes) {
      if (row.actionDate < LOCAL_EXECUTIVE_FROM) {
        bump('legistar_veto_before_window');
        continue;
      }
      drafts.push({
        scope,
        kind: 'matter_vetoed',
        ref: `${measureKey}@${row.actionDate}`,
        officeKey: client.officeKey,
        namedActor: null,
        measureKey,
        identifier: matter.file,
        title,
        date: row.actionDate,
        actionText: row.actionName,
        number: null,
        agreementModel: null,
        sourceUrl: legistarMatterUrl(client.client, matter),
        documentUrl: null,
      });
    }
  }
  return drafts;
}

/** The matter's title as written, else its name; null when it has neither. */
function titleOf(matter: LegistarMatter): string | null {
  const title = matter.title ?? matter.name;
  return title === null || title.trim() === '' ? null : title;
}

/**
 * Reads the mayoral vetoes of one state scope's clients: per client, its statuses (one request),
 * the matters in its verified veto statuses changed at or after `since` (default the window's
 * first day), then each matter's history (one request a matter). Every request goes through the
 * fetcher, whose per-host lock and day's count every process on the machine shares (D-796); with
 * `budget`, at most that many requests are made. When the budget or the day's count is spent, or
 * the host refuses, the run stops: the client being read and every later one wait for the next
 * day, and nothing of the interrupted client is kept. A client whose own answer fails is counted
 * and the run goes on.
 */
export async function readLocalVetoes(
  ctx: RunContext,
  input: {
    readonly scope: string;
    readonly index: HolderIndex;
    readonly clients: LegistarClientsFile;
    readonly since?: string | null;
    readonly budget?: number | null;
  },
): Promise<LocalVetoRead> {
  const placement = placeVetoClients(input.index, input.clients);
  const dropped = new Map<string, number>();
  const bump = (name: string): void => {
    dropped.set(name, (dropped.get(name) ?? 0) + 1);
  };
  for (const entry of placement.noMayor) {
    if (entry.state === input.scope) bump('legistar_no_mayor_office');
  }
  for (const entry of placement.severalMayors) {
    if (entry.state === input.scope) bump('legistar_several_mayor_offices');
  }
  const clients = placement.placed.filter((client) => client.state === input.scope);
  const counted = countedFetcher(ctx.fetcher, input.budget ?? null);
  const run: RunContext = { ...ctx, fetcher: counted.fetcher };
  const since = input.since ?? LOCAL_EXECUTIVE_FROM;
  const drafts: ExecutiveDraft[] = [];
  const done: string[] = [];
  const failed: string[] = [];
  const waiting: string[] = [];
  let stop: LocalExecutiveStop = 'done';
  for (const client of clients) {
    if (stop !== 'done') {
      waiting.push(client.client);
      continue;
    }
    const own = new Map<string, number>();
    const bumpOwn = (name: string): void => {
      own.set(name, (own.get(name) ?? 0) + 1);
    };
    let got: Awaited<ReturnType<typeof readClient>>;
    try {
      got = await readClient(run, input.scope, client, since, bumpOwn);
    } catch (error) {
      const outcome = outcomeOf(error);
      if (outcome === null) throw error;
      if (outcome === 'client_failed') {
        failed.push(client.client);
        bump('legistar_client_failed');
        continue;
      }
      stop = outcome;
      waiting.push(client.client);
      if (outcome === 'host_refused') bump('legistar_host_refused');
      continue;
    }
    if (got === 'no_veto_status') {
      // The verified status names are no longer the client's: its last good rows stand.
      failed.push(client.client);
      bump('legistar_veto_status_missing');
      continue;
    }
    for (const [name, count] of own) dropped.set(name, (dropped.get(name) ?? 0) + count);
    appendAll(drafts, got);
    done.push(client.client);
  }
  if (waiting.length > 0) dropped.set('legistar_client_waiting', waiting.length);
  const inScope = (entry: { client: string; state: string }): boolean =>
    entry.state === input.scope;
  return {
    drafts,
    dropped: Object.fromEntries(dropped),
    done,
    failed,
    waiting,
    noMayorOffice: placement.noMayor.filter(inScope).map((entry) => entry.client),
    severalMayorOffices: placement.severalMayors.filter(inScope).map((entry) => entry.client),
    unplaced: placement.unplaced,
    requests: counted.used(),
    stop,
  };
}

/**
 * One state scope's mayoral vetoes as rows with their holders, the queues and the report
 * (buildExecutiveOutput), with the read's client lists for the caller that merges a stopped run
 * into the last complete part.
 */
export async function buildLocalExecutive(
  ctx: RunContext,
  input: Parameters<typeof readLocalVetoes>[1],
): Promise<{ output: ExecutiveOutput; read: LocalVetoRead }> {
  const read = await readLocalVetoes(ctx, input);
  const output = buildExecutiveOutput(input.index, {
    scope: input.scope,
    drafts: read.drafts,
    checkedAt: ctx.now.toISOString(),
    dropped: read.dropped,
  });
  return { output, read };
}

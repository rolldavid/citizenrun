// Discovery of Legistar clients for the local stage (PIPE-records-legistar step 1): client names
// derived from the Census listing's larger governments, then every listed client (re-checked:
// clients leave), then the names of a hand-kept file, each probed with one request, and each
// client found checked. A pass spans several runs under the request budget, so the run keeps its
// fixed list of names and the next one to probe in the folder it is given and continues there. It
// writes only to that folder: nothing to the bucket and nothing to `data/`. Logs carry counts only.
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import { LEGISTAR_CLIENT_NAME } from '../lib/data-files-local.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError } from '../lib/yaml.ts';
import { LISTING_EDITION, readParsedListing } from '../sources/census-gus.ts';
import { DatasetFileMissingError } from '../sources/dataset.ts';
import {
  DISCOVERY_OPENER,
  discoveryUniverse,
  gusUnit,
  probeNames,
  registrableLabel,
} from '../sources/legistar-discover.ts';
import type { GusUnit } from '../sources/legistar-discover.ts';
import { localOption } from '../sources/legistar-model.ts';
import type { LegistarEvent, LocalItem } from '../sources/legistar-model.ts';
import {
  LEGISTAR_HOST,
  LegistarError,
  legistarBodies,
  legistarEventItems,
  legistarEvents,
  legistarItemVotes,
  legistarProbe,
} from '../sources/legistar.ts';
import type { LegistarAnswer } from '../sources/legistar.ts';
import { BudgetExhausted, chooseMainBody, withRequestBudget } from './local-client.ts';
import { LOCAL_RUN_REQUEST_BUDGET } from './local-constants.ts';

// The universe and the name forms are the Census listing's, shared with the data lane's reader.
export { discoveryUniverse, probeNames, registrableLabel };
export type { GusUnit };

const PID6 = z.string().regex(/^\d{6}$/);
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const COUNT = z.int().min(0);

const ProgressNameSchema = z.strictObject({
  name: z.string().regex(LEGISTAR_CLIENT_NAME),
  pid6: PID6.nullable(),
});

/** `progress.json`: the fixed list of names, the next one to probe and whether the pass is done. */
export const DiscoverProgressSchema = z
  .strictObject({
    started_at: IsoInstantSchema,
    names: z.array(ProgressNameSchema),
    next: COUNT,
    done: z.boolean(),
  })
  .refine((progress) => progress.next <= progress.names.length, {
    message: 'next is past the last name',
    path: ['next'],
  });
export type DiscoverProgress = z.infer<typeof DiscoverProgressSchema>;

export const PROBE_ANSWERS = [
  'ok',
  'not_client',
  'token_required',
  'events_not_public',
  'error',
] as const;

/** One line of `probes.ndjson`: a name, its government's PID6 when it has one, the answer. */
export const DiscoverProbeSchema = z.strictObject({
  name: z.string().regex(LEGISTAR_CLIENT_NAME),
  pid6: PID6.nullable(),
  answer: z.enum(PROBE_ANSWERS),
  status: z.int().nullable(),
});
export type DiscoverProbe = z.infer<typeof DiscoverProbeSchema>;

export const CLIENT_STATUSES = [
  'member_votes',
  'actions_only',
  'agenda_only',
  'no_recent_events',
  'token_required',
  'events_not_public',
  'error',
] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

/**
 * One line of `clients.ndjson`: a client found, the government it was probed for (never asserted
 * as its government: a short name can be another government's client), its main body and status.
 */
export const DiscoverClientSchema = z.strictObject({
  client: z.string().regex(LEGISTAR_CLIENT_NAME),
  pid6: PID6.nullable(),
  state: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  main_body_id: z.string().nullable(),
  main_body_name: z.string().nullable(),
  events_365: COUNT.nullable(),
  last_event_on: DATE.nullable(),
  status: z.enum(CLIENT_STATUSES),
});
export type DiscoverClient = z.infer<typeof DiscoverClientSchema>;

const answerCounts = z.strictObject({
  ok: COUNT,
  not_client: COUNT,
  token_required: COUNT,
  events_not_public: COUNT,
  error: COUNT,
});
const statusCounts = z.strictObject({
  member_votes: COUNT,
  actions_only: COUNT,
  agenda_only: COUNT,
  no_recent_events: COUNT,
  token_required: COUNT,
  events_not_public: COUNT,
  error: COUNT,
});

/** `discovery.json`, written once every name is probed and every client checked. */
export const DiscoveryReportSchema = z.strictObject({
  started_at: IsoInstantSchema,
  finished_at: IsoInstantSchema,
  universe: COUNT,
  names: COUNT,
  answers: answerCounts,
  statuses: statusCounts,
  clients: z.array(DiscoverClientSchema),
});
export type DiscoveryReport = z.infer<typeof DiscoveryReportSchema>;

export const PROGRESS_FILE = 'progress.json';
export const PROBES_FILE = 'probes.ndjson';
export const CLIENTS_FILE = 'clients.ndjson';
export const REPORT_FILE = 'discovery.json';

/** The days back the client check reads events over. */
const CHECK_DAYS = 365;
/** Acted items whose votes the client check reads, at most. */
const CHECK_VOTE_ITEMS = 4;

// --- the folder ---

/** A file of the folder that is not what it should be; the folder is left as it is. */
class OutFolderError extends Error {
  override readonly name = 'OutFolderError';
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function writeAtomic(path: string, value: unknown): Promise<void> {
  await writeFile(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
}

async function readProgress(out: string): Promise<DiscoverProgress | null> {
  const body = await readText(join(out, PROGRESS_FILE));
  if (body === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OutFolderError(`${PROGRESS_FILE} is not JSON`);
  }
  const progress = DiscoverProgressSchema.safeParse(parsed);
  if (!progress.success) throw new OutFolderError(`${PROGRESS_FILE} is not a progress record`);
  return progress.data;
}

async function readLines<T>(path: string, schema: z.ZodType<T>): Promise<T[]> {
  const body = await readText(path);
  if (body === null) return [];
  return body
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        throw new OutFolderError('a line of the folder is not JSON');
      }
      const row = schema.safeParse(parsed);
      if (!row.success) throw new OutFolderError('a line of the folder is not a discovery row');
      return row.data;
    });
}

/** The probes written to the folder, in order. */
export function readDiscoverProbes(out: string): Promise<DiscoverProbe[]> {
  return readLines(join(out, PROBES_FILE), DiscoverProbeSchema);
}

/** The clients written to the folder, in order. */
export function readDiscoverClients(out: string): Promise<DiscoverClient[]> {
  return readLines(join(out, CLIENTS_FILE), DiscoverClientSchema);
}

// --- the names ---

/** The names of a `--names-file`: one a line, blank lines skipped; null when a line is no client name. */
export function parseNamesFile(body: string): string[] | null {
  const names: string[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    if (!LEGISTAR_CLIENT_NAME.test(line)) return null;
    names.push(line);
  }
  return names;
}

type NameEntry = DiscoverProgress['names'][number];

/** The pass's fixed list: the universe's names, the listed clients, the file's names; repeats dropped. */
export function discoverNames(
  universe: readonly GusUnit[],
  listed: readonly NameEntry[],
  fromFile: readonly string[],
): NameEntry[] {
  const seen = new Set<string>();
  const out: NameEntry[] = [];
  const add = (entry: NameEntry): void => {
    if (seen.has(entry.name)) return;
    seen.add(entry.name);
    out.push(entry);
  };
  for (const unit of universe) {
    for (const name of probeNames(unit)) add({ name, pid6: unit.pid6 });
  }
  for (const entry of listed) add(entry);
  for (const name of fromFile) add({ name, pid6: null });
  return out;
}

// --- one name ---

/** The fetcher's refusals that stop the host for the run and mark nothing (D-562). */
const REFUSALS: ReadonlySet<string> = new Set([
  'blocked_host',
  'election_night',
  'election_night_pace',
  'not_https',
  'retry_later',
  'needs_browser',
  'local_only',
  'terms_unread',
  'challenge',
]);
/** The day's count or a per-run cap spent: like the run's own budget, the next run continues. */
const CAPS: ReadonlySet<string> = new Set(['daily_cap', 'host_cap']);

type Stop = 'budget' | 'refused';

function stopFor(error: unknown): Stop | null {
  if (error instanceof BudgetExhausted) return 'budget';
  if (error instanceof LegistarError) {
    if (CAPS.has(error.reason)) return 'budget';
    if (REFUSALS.has(error.reason)) return 'refused';
  }
  return null;
}

function statusOf(answer: LegistarAnswer): number | null {
  return answer.kind === 'error' ? answer.status : null;
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function newestFirst(a: LegistarEvent, b: LegistarEvent): number {
  return a.date < b.date ? 1 : a.date > b.date ? -1 : Number(b.id) - Number(a.id);
}

type Check = Pick<
  DiscoverClient,
  'main_body_id' | 'main_body_name' | 'events_365' | 'last_event_on' | 'status'
>;

const NO_BODY: Omit<Check, 'status'> = {
  main_body_id: null,
  main_body_name: null,
  events_365: null,
  last_event_on: null,
};

/**
 * A client's check: its bodies; its events of the last 365 days with no body filter; the main
 * body; for the main body's newest event that has items, those items and the votes of up to four
 * acted items. `member_votes` when a vote row maps to yes or no; `actions_only` when items are
 * acted and none does; `agenda_only` when no item is acted (or no event has items);
 * `no_recent_events` when the main body has no event in the 365 days (or no body is a main body).
 */
async function checkClient(ctx: RunContext, client: string): Promise<Check> {
  const bodies = await legistarBodies(ctx, client);
  const events = await legistarEvents(ctx, client, {
    bodyId: null,
    from: addDays(ctx.today, -CHECK_DAYS),
    before: null,
  });
  const mainId = chooseMainBody(bodies, events);
  const main = mainId === null ? null : (bodies.find((body) => body.id === mainId) ?? null);
  const mainEvents = events.filter((event) => event.bodyId === mainId).sort(newestFirst);
  const base = {
    main_body_id: main?.id ?? null,
    main_body_name: main?.name ?? null,
    events_365: mainEvents.length,
    last_event_on: mainEvents[0]?.date ?? null,
  };
  if (mainEvents.length === 0) return { ...base, status: 'no_recent_events' };
  let items: LocalItem[] = [];
  for (const event of mainEvents) {
    items = await legistarEventItems(ctx, client, event);
    if (items.length > 0) break;
  }
  const acted = items.filter((item) => item.actionName !== null);
  if (acted.length === 0) return { ...base, status: 'agenda_only' };
  for (const item of acted.slice(0, CHECK_VOTE_ITEMS)) {
    const votes = await legistarItemVotes(ctx, client, item.itemId);
    if (votes.some((vote) => ['yes', 'no'].includes(localOption(vote.value) ?? ''))) {
      return { ...base, status: 'member_votes' };
    }
  }
  return { ...base, status: 'actions_only' };
}

type One =
  | { readonly kind: 'stop'; readonly reason: Stop }
  | { readonly kind: 'row'; readonly probe: DiscoverProbe; readonly client: DiscoverClient | null };

async function discoverOne(ctx: RunContext, entry: NameEntry, state: string | null): Promise<One> {
  const client = (check: Check): DiscoverClient => ({
    client: entry.name,
    pid6: entry.pid6,
    state,
    ...check,
  });
  let answer: LegistarAnswer;
  try {
    answer = await legistarProbe(ctx, entry.name);
  } catch (error) {
    const stop = stopFor(error);
    if (stop !== null) return { kind: 'stop', reason: stop };
    if (!(error instanceof LegistarError)) throw error;
    return {
      kind: 'row',
      probe: { ...entry, answer: 'error', status: statusOf(error.answer) },
      client: null,
    };
  }
  switch (answer.kind) {
    case 'not_client':
    case 'error':
      return {
        kind: 'row',
        probe: { ...entry, answer: answer.kind, status: statusOf(answer) },
        client: null,
      };
    case 'token_required':
    case 'events_not_public':
      // A token client is recorded and never read further (D-331 rule 2).
      return {
        kind: 'row',
        probe: { ...entry, answer: answer.kind, status: null },
        client: client({ ...NO_BODY, status: answer.kind }),
      };
    case 'ok':
      break;
  }
  const probe: DiscoverProbe = { ...entry, answer: 'ok', status: null };
  try {
    return { kind: 'row', probe, client: client(await checkClient(ctx, entry.name)) };
  } catch (error) {
    const stop = stopFor(error);
    if (stop !== null) return { kind: 'stop', reason: stop };
    if (!(error instanceof LegistarError)) throw error;
    const status: ClientStatus =
      error.answer.kind === 'token_required' || error.answer.kind === 'events_not_public'
        ? error.answer.kind
        : 'error';
    return { kind: 'row', probe, client: client({ ...NO_BODY, status }) };
  }
}

// --- the run ---

export type LocalDiscoverOptions = {
  readonly out: string;
  readonly namesFile: string | null;
  /** The repository whose `data/records/` lists the clients to re-check; this repository by default. */
  readonly repoRoot?: string;
  /** Requests to the Legistar host in this run; `LOCAL_RUN_REQUEST_BUDGET` by default. */
  readonly requestBudget?: number;
};

export type LocalDiscoverStop =
  | 'done'
  | 'finished_before'
  | 'budget'
  | 'refused'
  | 'census_gus_missing'
  | 'names_file_invalid'
  | 'data_files_invalid'
  | 'out_unreadable';

export type LocalDiscoverResult = {
  readonly exitCode: number;
  readonly stopped: LocalDiscoverStop;
  readonly next: number;
  readonly total: number;
  readonly probed: number;
  readonly clients: number;
  readonly requests: number;
};

async function readUnits(ctx: RunContext): Promise<GusUnit[] | null> {
  const units: GusUnit[] = [];
  try {
    for await (const row of readParsedListing(ctx, LISTING_EDITION)) {
      const unit = gusUnit(row);
      if (unit !== null) units.push(unit);
    }
  } catch (error) {
    if (error instanceof DatasetFileMissingError) return null;
    throw error;
  }
  return units;
}

const CENSUS_JURISDICTION = /^census:(\d{6})$/;

type Listed = { readonly entry: NameEntry; readonly scope: string | null };

/** The Legistar clients of `data/records/legistar-clients.yaml`, with the PID6 and scope of each. */
function listedClients(root: string): Listed[] {
  const files = loadRecordsFiles(root);
  const scopes = new Map((files.bodies ?? []).map((body) => [body.key, body]));
  return (files.legistarClients ?? []).flatMap((client) => {
    const body = scopes.get(client.body);
    // A client of another source (CivicClerk, Socrata) is no Legistar name to probe.
    if (body !== undefined && body.source !== 'legistar') return [];
    if (!LEGISTAR_CLIENT_NAME.test(client.client)) return [];
    const pid6 = CENSUS_JURISDICTION.exec(client.jurisdiction)?.[1] ?? null;
    const scope =
      body !== undefined && /^[A-Z]{2}$/.test(body.scope) && body.scope !== 'US'
        ? body.scope
        : null;
    return [{ entry: { name: client.client, pid6 }, scope }];
  });
}

function tally<K extends string>(keys: readonly K[], values: readonly K[]): Record<K, number> {
  const counts = Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
  for (const value of values) counts[value] += 1;
  return counts;
}

/**
 * Probes the pass's names into the folder `out` and checks each client found, within one request
 * budget (`requestBudget`, `LOCAL_RUN_REQUEST_BUDGET` by default). The first run writes
 * `progress.json` with the fixed list of names; a run with the same folder continues at `next`, and
 * a finished folder is reported and left unchanged. Each name's probe line (and client line) is
 * written once the name is finished; the budget or the day's count spent saves `next` and exits 0;
 * a host the fetcher refuses ends the run with exit 1. When every name is done, `discovery.json`.
 * The process asks `DISCOVERY_OPENER` once before its first probe (D-984); that request counts.
 */
export async function runLocalDiscoverWithResult(
  ctx: RunContext,
  opts: LocalDiscoverOptions,
): Promise<LocalDiscoverResult> {
  const budget = opts.requestBudget ?? LOCAL_RUN_REQUEST_BUDGET;
  const counts = { probed: 0, clients: 0, requests: 0 };
  const ended = (
    stopped: LocalDiscoverStop,
    exitCode: number,
    progress: DiscoverProgress | null,
  ): LocalDiscoverResult => {
    const result = {
      exitCode,
      stopped,
      next: progress?.next ?? 0,
      total: progress?.names.length ?? 0,
      ...counts,
    };
    ctx.log.info('local_discover.done', { ...result });
    return result;
  };
  await mkdir(opts.out, { recursive: true });
  let progress: DiscoverProgress | null;
  try {
    progress = await readProgress(opts.out);
  } catch (error) {
    if (error instanceof OutFolderError) return ended('out_unreadable', 1, null);
    throw error;
  }
  if (progress?.done === true) return ended('finished_before', 0, progress);
  const units = await readUnits(ctx);
  if (units === null) {
    ctx.log.error('census_gus_missing', {});
    return ended('census_gus_missing', 1, progress);
  }
  let listed: Listed[];
  try {
    listed = listedClients(opts.repoRoot ?? repoRoot());
  } catch (error) {
    if (error instanceof DataFileError) return ended('data_files_invalid', 1, progress);
    throw error;
  }
  const universe = discoveryUniverse(units);
  if (progress === null) {
    let fromFile: string[] = [];
    if (opts.namesFile !== null) {
      const body = await readText(opts.namesFile);
      const parsed = body === null ? null : parseNamesFile(body);
      if (parsed === null) return ended('names_file_invalid', 2, null);
      fromFile = parsed;
    }
    progress = {
      started_at: ctx.now.toISOString(),
      names: discoverNames(
        universe,
        listed.map((client) => client.entry),
        fromFile,
      ),
      next: 0,
      done: false,
    };
    await writeAtomic(join(opts.out, PROGRESS_FILE), progress);
  }

  const unitState = new Map(units.map((unit) => [unit.pid6, unit.state]));
  const listedScope = new Map(listed.map((client) => [client.entry.name, client.scope]));
  const stateOf = (entry: NameEntry): string | null =>
    (entry.pid6 === null ? undefined : unitState.get(entry.pid6)) ??
    listedScope.get(entry.name) ??
    null;

  const { ctx: run, budget: hostBudget } = withRequestBudget(ctx, budget);
  const used = (): number => budget - hostBudget.remaining(LEGISTAR_HOST);
  let stopped: Stop | null = null;
  if (progress.next < progress.names.length) {
    try {
      await legistarProbe(run, DISCOVERY_OPENER);
    } catch (error) {
      stopped = stopFor(error);
      if (stopped === null && !(error instanceof LegistarError)) throw error;
    }
  }
  while (stopped === null && progress.next < progress.names.length) {
    const entry = progress.names[progress.next];
    if (entry === undefined) break;
    const one = await discoverOne(run, entry, stateOf(entry));
    if (one.kind === 'stop') {
      stopped = one.reason;
      break;
    }
    await appendFile(join(opts.out, PROBES_FILE), `${JSON.stringify(one.probe)}\n`);
    counts.probed += 1;
    if (one.client !== null) {
      await appendFile(join(opts.out, CLIENTS_FILE), `${JSON.stringify(one.client)}\n`);
      counts.clients += 1;
    }
    progress = { ...progress, next: progress.next + 1 };
    await writeAtomic(join(opts.out, PROGRESS_FILE), progress);
  }
  counts.requests = used();
  if (stopped !== null) return ended(stopped, stopped === 'budget' ? 0 : 1, progress);

  let probes: DiscoverProbe[];
  let clients: DiscoverClient[];
  try {
    probes = await readDiscoverProbes(opts.out);
    clients = await readDiscoverClients(opts.out);
  } catch (error) {
    if (error instanceof OutFolderError) return ended('out_unreadable', 1, progress);
    throw error;
  }
  const report = DiscoveryReportSchema.parse({
    started_at: progress.started_at,
    finished_at: ctx.now.toISOString(),
    universe: universe.length,
    names: progress.names.length,
    answers: tally(
      PROBE_ANSWERS,
      probes.map((probe) => probe.answer),
    ),
    statuses: tally(
      CLIENT_STATUSES,
      clients.map((client) => client.status),
    ),
    clients,
  });
  await writeAtomic(join(opts.out, REPORT_FILE), report);
  progress = { ...progress, done: true };
  await writeAtomic(join(opts.out, PROGRESS_FILE), progress);
  return ended('done', 0, progress);
}

/** `runLocalDiscoverWithResult` with the exit code only. */
export async function runLocalDiscover(
  ctx: RunContext,
  opts: LocalDiscoverOptions,
): Promise<number> {
  return (await runLocalDiscoverWithResult(ctx, opts)).exitCode;
}

/** The command's one output line: counts only. */
export function discoverLine(result: LocalDiscoverResult): string {
  return `records-local --discover: stopped=${result.stopped} next=${String(result.next)}/${String(result.total)} probed=${String(result.probed)} clients=${String(result.clients)} requests=${String(result.requests)}`;
}

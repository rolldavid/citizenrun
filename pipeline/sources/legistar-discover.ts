// Legistar client discovery: there is no client directory, so client names are derived from the
// Census listing's larger governments and probed on the Legistar Web API, one request a name, and
// each client found is checked (D-331, D-770, D-796). A pass spans several days under the host's
// daily count: the run keeps its progress in the folder it is given and continues there.
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  LEGISTAR_CLIENT_NAME,
  LegistarDiscoveryClientSchema,
  legistarDiscoveryPath,
  loadDiscoveredLegistarClients,
  loadLegistarDiscovery,
  renderLegistarDiscovery,
} from '../lib/data-files-local.ts';
import type {
  DiscoveredLegistarClient,
  LegistarDiscovery,
  LegistarDiscoveryClient,
  LegistarDiscoveryProgress,
} from '../lib/data-files-local.ts';
import type { FetchRequest, Fetcher } from '../lib/fetch/types.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { UnitTypeError, unitKind } from '../stages/base/listing.ts';
import { LISTING_EDITION, readParsedListing } from './census-gus.ts';
import type { ParsedListingRow } from './census-gus.ts';
import { DatasetFileMissingError } from './dataset.ts';
import { LegistarError, legistarBodies, legistarEvents, legistarProbe } from './legistar.ts';
import type { LegistarAnswer, LegistarErrorReason } from './legistar.ts';

// --- the universe and the names ---

/** One government of the Census listing, as discovery reads it. */
export type GusUnit = {
  readonly pid6: string;
  readonly name: string;
  readonly kind: 'municipality' | 'county' | 'township' | 'other';
  readonly state: string;
  readonly population: number | null;
  readonly webAddress: string | null;
};

/** The smallest population of a government discovery probes, by kind. */
export const DISCOVERY_MIN_POPULATION: Readonly<Record<Exclude<GusUnit['kind'], 'other'>, number>> =
  Object.freeze({ municipality: 50_000, county: 100_000, township: 50_000 });

/** A listing row as a unit; null for a row with no state. */
export function gusUnit(row: ParsedListingRow): GusUnit | null {
  if (row.state === null) {
    return null;
  }
  let kind: GusUnit['kind'];
  try {
    const found = unitKind(row);
    kind =
      found === 'city'
        ? 'municipality'
        : found === 'county' || found === 'township'
          ? found
          : 'other';
  } catch (error) {
    if (!(error instanceof UnitTypeError)) {
      throw error;
    }
    kind = 'other';
  }
  return {
    pid6: row.pid6,
    name: row.unit_name,
    kind,
    state: row.state,
    population: row.population,
    webAddress: row.web_address,
  };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Municipalities and townships of 50,000 people or more and counties of 100,000 or more, largest
 * first, then by PID6.
 */
export function discoveryUniverse(units: readonly GusUnit[]): GusUnit[] {
  return units
    .filter((unit) => {
      if (unit.kind === 'other' || unit.population === null) {
        return false;
      }
      return unit.population >= DISCOVERY_MIN_POPULATION[unit.kind];
    })
    .sort((a, b) => (b.population ?? 0) - (a.population ?? 0) || byteOrder(a.pid6, b.pid6));
}

/**
 * The registrable label of a web address: its host without a leading `www.`; for a host ending
 * `.us` with four or more labels the third from the right (`co.price.wi.us` → `price`), with three
 * the first (`fixtureville.zz.us` → `fixtureville`); otherwise the second from the right
 * (`seattle.gov` → `seattle`). A bare domain is read as `https://<domain>/`; null when the value
 * is no URL with a host name.
 */
export function registrableLabel(webAddress: string): string | null {
  const text = webAddress.trim();
  if (text === '') {
    return null;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let host: string;
  try {
    host = new URL(withScheme).hostname.toLowerCase();
  } catch {
    return null;
  }
  host = host.endsWith('.') ? host.slice(0, -1) : host;
  if (host.startsWith('www.')) {
    host = host.slice('www.'.length);
  }
  const labels = host.split('.');
  const last = labels.at(-1) ?? '';
  if (labels.length < 2 || labels.some((label) => label === '') || /^\d+$/.test(last)) {
    return null;
  }
  if (last === 'us' && labels.length >= 4) {
    return labels[labels.length - 3] ?? null;
  }
  if (last === 'us' && labels.length === 3) {
    return labels[0] ?? null;
  }
  return labels[labels.length - 2] ?? null;
}

const LEADING_WORDS: ReadonlySet<string> = new Set([
  'city of',
  'town of',
  'village of',
  'borough of',
  'township of',
  'county of',
]);
const TRAILING_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'village',
  'borough',
  'township',
  'county',
]);

/** The words of a unit's name folded to `a-z0-9`, without a leading `city of` or a trailing `city`. */
function coreWords(name: string): string[] {
  const folded = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replaceAll('&', ' and ')
    .replace(/\s/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/ +/g, ' ')
    .trim();
  let words = folded === '' ? [] : folded.split(' ');
  if (words.length > 2 && LEADING_WORDS.has(`${words[0] ?? ''} ${words[1] ?? ''}`)) {
    words = words.slice(2);
  }
  if (words.length > 1 && TRAILING_WORDS.has(words.at(-1) ?? '')) {
    words = words.slice(0, -1);
  }
  return words;
}

/** The forms of a unit's name, before the web address's label; the first is its joined form. */
function nameForms(unit: GusUnit): string[] {
  const words = coreWords(unit.name);
  const joined = words.join('');
  if (joined === '') {
    return [];
  }
  switch (unit.kind) {
    case 'municipality':
    case 'township':
      return [joined, `cityof${joined}`, `${joined}${unit.state.toLowerCase()}`, `${joined}gov`];
    case 'county':
      return [`${joined}county`, `${words.join('-')}-county`, `${joined}co`];
    case 'other':
      return [];
  }
}

function validNames(names: readonly (string | null)[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    if (name !== null && LEGISTAR_CLIENT_NAME.test(name) && !out.includes(name)) {
      out.push(name);
    }
  }
  return out;
}

function webLabel(unit: GusUnit): string | null {
  return unit.webAddress === null ? null : registrableLabel(unit.webAddress);
}

/**
 * The client names to probe for a unit: a municipality or township gives `joined`,
 * `cityof<joined>`, `<joined><state>`, `<joined>gov`; a county `<joined>county`,
 * `<words>-county`, `<joined>co`; every unit adds its web address's registrable label. Names that
 * are no client name are dropped, and repeats.
 */
export function probeNames(unit: GusUnit): string[] {
  return validNames([...nameForms(unit), webLabel(unit)]);
}

/** Pass A's names for a unit: its web address's label, then its joined form. */
function passANames(unit: GusUnit): string[] {
  return validNames([webLabel(unit), nameForms(unit)[0] ?? null]);
}

export type DiscoveryName = { name: string; pid6: string };

/**
 * The names of a pass, government by government in the universe's order: pass A each unit's
 * label and joined form, pass B every other form of `probeNames`. A name in `skip` (listed in the
 * client list, or already probed) or given by an earlier unit is not repeated.
 */
export function discoveryNames(
  universe: readonly GusUnit[],
  pass: 'A' | 'B',
  skip: ReadonlySet<string>,
): DiscoveryName[] {
  const seen = new Set(skip);
  const passA = pass === 'B' ? new Set(universe.flatMap(passANames)) : null;
  const out: DiscoveryName[] = [];
  for (const unit of universe) {
    const names =
      passA === null ? passANames(unit) : probeNames(unit).filter((name) => !passA.has(name));
    for (const name of names) {
      if (!seen.has(name)) {
        seen.add(name);
        out.push({ name, pid6: unit.pid6 });
      }
    }
  }
  return out;
}

// --- the run's folder ---

export type DiscoveryProgress = {
  readonly started_at: string;
  readonly pass: 'A' | 'B';
  readonly names: readonly { name: string; pid6: string }[];
  readonly next: number;
  readonly done: boolean;
};

const DiscoveryNameSchema = z.strictObject({
  name: z.string().regex(LEGISTAR_CLIENT_NAME),
  pid6: z.string().regex(/^\d{6}$/),
});

export const DiscoveryProgressSchema = z
  .strictObject({
    started_at: IsoInstantSchema,
    pass: z.enum(['A', 'B']),
    names: z.array(DiscoveryNameSchema),
    next: z.int().min(0),
    done: z.boolean(),
  })
  .refine((progress) => progress.next <= progress.names.length, {
    message: 'next is past the last name',
    path: ['next'],
  });

/** One probe's answer, a line of `probes.ndjson`. */
export const DiscoveryProbeSchema = z.strictObject({
  name: z.string().regex(LEGISTAR_CLIENT_NAME),
  pid6: z.string().regex(/^\d{6}$/),
  pass: z.enum(['A', 'B']),
  answer: z.enum(['ok', 'not_client', 'token_required', 'events_not_public', 'error', 'refused']),
  status: z.int().nullable(),
  checked_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type DiscoveryProbe = z.infer<typeof DiscoveryProbeSchema>;

export const PROGRESS_FILE = 'progress.json';
export const PROBES_FILE = 'probes.ndjson';
export const CLIENTS_FILE = 'clients.ndjson';

/** A run folder that cannot be used: `no_progress`, or a file of it that is not what it should be. */
export class DiscoveryOutError extends Error {
  override readonly name = 'DiscoveryOutError';
  readonly reason: 'no_progress' | 'unreadable_file';

  constructor(reason: 'no_progress' | 'unreadable_file', detail: string) {
    super(detail);
    this.reason = reason;
  }
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function readProgress(out: string): Promise<DiscoveryProgress | null> {
  const text = await readText(join(out, PROGRESS_FILE));
  if (text === null) {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new DiscoveryOutError('unreadable_file', `${PROGRESS_FILE} is not JSON`);
  }
  const parsed = DiscoveryProgressSchema.safeParse(json);
  if (!parsed.success) {
    throw new DiscoveryOutError(
      'unreadable_file',
      `${PROGRESS_FILE} is not a discovery progress record`,
    );
  }
  return parsed.data;
}

async function writeProgress(out: string, progress: DiscoveryProgress): Promise<void> {
  const path = join(out, PROGRESS_FILE);
  await writeFile(`${path}.tmp`, `${JSON.stringify(progress, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
}

async function readLines<T>(path: string, schema: z.ZodType<T>, label: string): Promise<T[]> {
  const text = await readText(path);
  if (text === null) {
    return [];
  }
  const rows: T[] = [];
  text.split('\n').forEach((line, index) => {
    if (line.trim() === '') {
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new DiscoveryOutError(
        'unreadable_file',
        `${label} line ${String(index + 1)} is not JSON`,
      );
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new DiscoveryOutError(
        'unreadable_file',
        `${label} line ${String(index + 1)} is not a ${label} row`,
      );
    }
    rows.push(parsed.data);
  });
  return rows;
}

/** The probes written to the folder `out`, in order. */
export function readDiscoveryProbes(out: string): Promise<DiscoveryProbe[]> {
  return readLines(join(out, PROBES_FILE), DiscoveryProbeSchema, PROBES_FILE);
}

/** The clients written to the folder `out`, in order. */
export function readDiscoveryClients(out: string): Promise<LegistarDiscoveryClient[]> {
  return readLines(join(out, CLIENTS_FILE), LegistarDiscoveryClientSchema, CLIENTS_FILE);
}

// --- the request budget ---

/** The run's request budget is spent. */
class BudgetSpent extends Error {
  override readonly name = 'BudgetSpent';
}

/** The fetcher with a count: a request past `budget` throws `BudgetSpent` and is never sent. */
function budgetedFetcher(inner: Fetcher, budget: number): { fetcher: Fetcher; used: () => number } {
  let used = 0;
  const spend = (): void => {
    if (used >= budget) {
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

// --- one name ---

/** A fetcher refusal that ends the run with `next` kept: the host is not asked again today. */
type HostStop = Extract<
  LegistarErrorReason,
  'blocked_host' | 'election_night' | 'election_night_pace' | 'not_https' | 'retry_later'
>;
export type DiscoveryStop = 'done' | 'budget' | HostStop;

type One =
  | { readonly kind: 'stop'; readonly reason: Exclude<DiscoveryStop, 'done'> }
  | {
      readonly kind: 'row';
      readonly probe: DiscoveryProbe;
      readonly client: LegistarDiscoveryClient | null;
    };

/** The stop an error means: the budget or the day's count spent, or a host the fetcher refuses. */
function stopFor(error: unknown): One | null {
  if (error instanceof BudgetSpent) {
    return { kind: 'stop', reason: 'budget' };
  }
  if (error instanceof LegistarError) {
    switch (error.reason) {
      // The browser path's per-host cap is a cap like the daily one.
      case 'daily_cap':
      case 'host_cap':
        return { kind: 'stop', reason: 'budget' };
      // A browser URL this run cannot read stops the host like a block (D-1005).
      case 'needs_browser':
      case 'local_only':
      case 'terms_unread':
        return { kind: 'stop', reason: 'blocked_host' };
      case 'blocked_host':
      case 'election_night':
      case 'election_night_pace':
      case 'not_https':
      case 'retry_later':
        return { kind: 'stop', reason: error.reason };
      case 'answer':
      case 'challenge':
      case 'invalid_json':
      case 'invalid_shape':
      case 'not_cached':
      case 'not_modified':
      case 'paging_ignored':
        return null;
    }
  }
  return null;
}

function statusOf(answer: LegistarAnswer): number | null {
  return answer.kind === 'error' ? answer.status : null;
}

/** A date `days` after (or before) the calendar date `date`. */
function shiftDate(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** The window of the client check: the last 365 days through today. */
const CHECK_DAYS = 365;

async function discoverOne(
  ctx: RunContext,
  entry: DiscoveryName,
  unit: GusUnit,
  pass: 'A' | 'B',
): Promise<One> {
  const today = ctx.today;
  const base = { name: entry.name, pid6: entry.pid6, pass, checked_on: today };
  const client = (
    answer: LegistarDiscoveryClient['answer'],
    events: { count: number; last: string | null } | null,
  ): LegistarDiscoveryClient => ({
    client: entry.name,
    pid6: entry.pid6,
    jurisdiction: `census:${entry.pid6}`,
    state: unit.state,
    answer,
    events_365: events?.count ?? null,
    last_event_on: events?.last ?? null,
    checked_on: today,
  });

  let answer: LegistarAnswer;
  try {
    answer = await legistarProbe(ctx, entry.name);
  } catch (error) {
    const stop = stopFor(error);
    if (stop !== null) {
      return stop;
    }
    if (error instanceof LegistarError && error.reason === 'challenge') {
      // A host that answered with a challenge is not asked again (D-331): recorded, never retried.
      return {
        kind: 'row',
        probe: { ...base, answer: 'refused', status: statusOf(error.answer) },
        client: client('refused', null),
      };
    }
    if (error instanceof LegistarError) {
      return {
        kind: 'row',
        probe: { ...base, answer: 'error', status: statusOf(error.answer) },
        client: null,
      };
    }
    throw error;
  }

  switch (answer.kind) {
    case 'not_client':
    case 'error':
      return {
        kind: 'row',
        probe: { ...base, answer: answer.kind, status: statusOf(answer) },
        client: null,
      };
    case 'token_required':
    case 'events_not_public':
      // A token client is recorded and never read further (D-331 rule 2).
      return {
        kind: 'row',
        probe: { ...base, answer: answer.kind, status: null },
        client: client(answer.kind, null),
      };
    case 'ok':
      break;
  }

  const probe: DiscoveryProbe = { ...base, answer: 'ok', status: null };
  try {
    await legistarBodies(ctx, entry.name);
    const events = await legistarEvents(ctx, entry.name, {
      bodyId: null,
      from: shiftDate(today, -CHECK_DAYS),
      before: shiftDate(today, 1),
    });
    const last = events.reduce<string | null>(
      (latest, event) => (latest === null || event.date > latest ? event.date : latest),
      null,
    );
    return { kind: 'row', probe, client: client('ok', { count: events.length, last }) };
  } catch (error) {
    const stop = stopFor(error);
    if (stop !== null) {
      return stop;
    }
    if (!(error instanceof LegistarError)) {
      throw error;
    }
    if (error.reason === 'challenge') {
      return { kind: 'row', probe, client: client('refused', null) };
    }
    if (error.answer.kind === 'events_not_public' || error.answer.kind === 'token_required') {
      return { kind: 'row', probe, client: client(error.answer.kind, null) };
    }
    // The name is a client; its check gave no count, which stays unknown.
    ctx.log.warn('legistar_discover.check_failed', { reason: error.reason });
    return { kind: 'row', probe, client: client('ok', null) };
  }
}

// --- the run ---

/** The default and largest request budget of one discovery run (D-770 as amended: at most 1,200). */
export const DISCOVERY_BUDGET = 1200;

/** A known `ok` client: every discovery process asks it first, before any probe (D-984). */
export const DISCOVERY_OPENER = 'seattle';

/**
 * The process's first request to the Legistar host, to a client known to answer, so no probe of
 * a token client is the host's first answer. Its answer is not recorded; a stop it meets is.
 */
async function openHost(ctx: RunContext): Promise<Exclude<DiscoveryStop, 'done'> | null> {
  try {
    await legistarProbe(ctx, DISCOVERY_OPENER);
  } catch (error) {
    const stop = stopFor(error);
    if (stop?.kind === 'stop') {
      return stop.reason;
    }
    if (!(error instanceof LegistarError)) {
      throw error;
    }
  }
  return null;
}

export type DiscoveryRunResult = {
  readonly exitCode: number;
  readonly stopped:
    DiscoveryStop | 'invalid_budget' | 'out_in_use' | 'nothing_to_resume' | 'census_gus_missing';
  readonly pass: 'A' | 'B' | null;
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
      if (unit !== null) {
        units.push(unit);
      }
    }
  } catch (error) {
    if (error instanceof DatasetFileMissingError) {
      return null;
    }
    throw error;
  }
  return units;
}

function ended(
  stopped: DiscoveryRunResult['stopped'],
  exitCode: number,
  progress: DiscoveryProgress | null,
  counts: { probed: number; clients: number; requests: number },
): DiscoveryRunResult {
  return {
    exitCode,
    stopped,
    pass: progress?.pass ?? null,
    next: progress?.next ?? 0,
    total: progress?.names.length ?? 0,
    ...counts,
  };
}

/**
 * Probes the names of the Census listing's larger governments (pass A, then pass B), checks each
 * client found, and writes only to the folder `out`: `probes.ndjson` and `clients.ndjson` (one
 * line each) and `progress.json`. A new run needs a folder with no `progress.json`; `resume`
 * continues the run there at `next`. The budget or the fetcher's day count spent saves `next`
 * and ends with exit 0 (`stopped=budget`); a host the fetcher refuses ends with exit 1. `dir` is
 * the data folder holding the client list, whose names are not probed again. The process asks
 * `DISCOVERY_OPENER` once before any probe; that request counts toward the budget.
 */
export async function runLegistarDiscoverWithResult(
  ctx: RunContext,
  opts: { readonly out: string; readonly budget: number; readonly resume: boolean },
  dir: string = dataDir(),
): Promise<DiscoveryRunResult> {
  const counts = { probed: 0, clients: 0, requests: 0 };
  if (!Number.isInteger(opts.budget) || opts.budget < 1 || opts.budget > DISCOVERY_BUDGET) {
    return ended('invalid_budget', 2, null, counts);
  }
  await mkdir(opts.out, { recursive: true });
  let progress = await readProgress(opts.out);
  if (progress !== null && !opts.resume) {
    return ended('out_in_use', 2, progress, counts);
  }
  if (progress === null && opts.resume) {
    return ended('nothing_to_resume', 2, null, counts);
  }
  if (progress?.done === true) {
    return ended('done', 0, progress, counts);
  }
  const units = await readUnits(ctx);
  if (units === null) {
    return ended('census_gus_missing', 1, progress, counts);
  }
  const universe = discoveryUniverse(units);
  const byPid6 = new Map(universe.map((unit) => [unit.pid6, unit]));
  const listed = new Set((await loadLegistarDiscovery(dir)).clients.map((entry) => entry.client));
  if (progress === null) {
    const discoveredClients = await loadDiscoveredLegistarClients({ dir }).catch(
      () => [] as readonly DiscoveredLegistarClient[],
    );
    const discoveredSlugs = new Set(discoveredClients.map((entry) => entry.client.toLowerCase()));
    const basePassA = discoveryNames(universe, 'A', listed);
    const prioritized = [
      ...basePassA.filter((item) => discoveredSlugs.has(item.name)),
      ...basePassA.filter((item) => !discoveredSlugs.has(item.name)),
    ];
    progress = {
      started_at: ctx.now.toISOString(),
      pass: 'A',
      names: prioritized,
      next: 0,
      done: false,
    };
    await writeProgress(opts.out, progress);
  }

  const budget = budgetedFetcher(ctx.fetcher, opts.budget);
  const run: RunContext = { ...ctx, fetcher: budget.fetcher };
  let stopped: DiscoveryStop;
  const opened = await openHost(run);
  for (;;) {
    if (opened !== null) {
      stopped = opened;
      break;
    }
    if (progress.next >= progress.names.length) {
      if (progress.pass === 'A') {
        const probed = (await readDiscoveryProbes(opts.out)).map((probe) => probe.name);
        progress = {
          ...progress,
          pass: 'B',
          names: discoveryNames(universe, 'B', new Set([...listed, ...probed])),
          next: 0,
        };
        await writeProgress(opts.out, progress);
        continue;
      }
      progress = { ...progress, done: true };
      await writeProgress(opts.out, progress);
      stopped = 'done';
      break;
    }
    if (budget.used() >= opts.budget) {
      stopped = 'budget';
      break;
    }
    const entry = progress.names[progress.next];
    const unit = entry === undefined ? undefined : byPid6.get(entry.pid6);
    if (entry === undefined || unit === undefined) {
      // The listing no longer holds the government: the name is passed over.
      progress = { ...progress, next: progress.next + 1 };
      await writeProgress(opts.out, progress);
      continue;
    }
    const one = await discoverOne(run, entry, unit, progress.pass);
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
    await writeProgress(opts.out, progress);
  }
  counts.requests = budget.used();
  const result = ended(
    stopped,
    stopped === 'done' || stopped === 'budget' ? 0 : 1,
    progress,
    counts,
  );
  ctx.log.info('legistar_discover.done', {
    stopped: result.stopped,
    pass: result.pass,
    next: result.next,
    total: result.total,
    probed: result.probed,
    clients: result.clients,
    requests: result.requests,
  });
  return result;
}

/** `runLegistarDiscoverWithResult` with the exit code only. */
export async function runLegistarDiscover(
  ctx: RunContext,
  opts: { readonly out: string; readonly budget: number; readonly resume: boolean },
  dir: string = dataDir(),
): Promise<number> {
  return (await runLegistarDiscoverWithResult(ctx, opts, dir)).exitCode;
}

// --- merge ---

export type DiscoveryMergeResult = {
  readonly added: number;
  readonly updated: number;
  readonly total: number;
  readonly progress: LegistarDiscoveryProgress;
};

/**
 * Writes the clients of `<out>/clients.ndjson` into the client list of `dir`: a new client is
 * added, a listed one takes the newer check's answer, counts and date (its Census code, unit and
 * state are kept), and no entry is removed. The list is sorted by state, then client, and its
 * `progress` takes the pass and `done` of `<out>/progress.json` and, as `checked_through`, the
 * latest probe date of the folder.
 */
export async function mergeLegistarDiscovery(opts: {
  readonly out: string;
  readonly dir?: string;
}): Promise<DiscoveryMergeResult> {
  const dir = opts.dir ?? dataDir();
  const progress = await readProgress(opts.out);
  if (progress === null) {
    throw new DiscoveryOutError('no_progress', `the folder holds no ${PROGRESS_FILE}`);
  }
  const rows = await readDiscoveryClients(opts.out);
  const probes = await readDiscoveryProbes(opts.out);
  const existing = await loadLegistarDiscovery(dir);
  const byClient = new Map(existing.clients.map((entry) => [entry.client, entry]));
  const listedBefore = new Set(byClient.keys());
  const addedNames = new Set<string>();
  const updatedNames = new Set<string>();
  for (const row of rows) {
    const found = byClient.get(row.client);
    if (found === undefined) {
      byClient.set(row.client, row);
      addedNames.add(row.client);
    } else if (row.checked_on >= found.checked_on) {
      byClient.set(row.client, {
        ...found,
        answer: row.answer,
        events_365: row.events_365,
        last_event_on: row.last_event_on,
        checked_on: row.checked_on,
      });
      if (listedBefore.has(row.client)) {
        updatedNames.add(row.client);
      }
    }
  }
  const added = addedNames.size;
  const latestProbe = probes.reduce<string | null>(
    (latest, probe) => (latest === null || probe.checked_on > latest ? probe.checked_on : latest),
    null,
  );
  const next: LegistarDiscovery = {
    progress: {
      pass: progress.pass,
      done: progress.done,
      checked_through: latestProbe ?? existing.progress.checked_through,
    },
    clients: [...byClient.values()].sort(
      (a, b) => byteOrder(a.state, b.state) || byteOrder(a.client, b.client),
    ),
  };
  const text = renderLegistarDiscovery(next);
  const path = legistarDiscoveryPath(dir);
  await writeFile(`${path}.tmp`, text);
  await rename(`${path}.tmp`, path);
  return {
    added,
    updated: updatedNames.size,
    total: next.clients.length,
    progress: next.progress,
  };
}

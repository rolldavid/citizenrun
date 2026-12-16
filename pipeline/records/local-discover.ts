// Discovery of Legistar clients for the local stage (PIPE-records-legistar step 1): client names
// derived from the Census listing's governments (counties, municipalities and townships, school
// districts and special districts, D-945), then every listed client (re-checked: clients leave),
// then the names of a hand-kept file, each probed with one request, and each client found checked.
// Two forms: the monthly pass in the bucket, which the daily local run continues after its head
// passes and which restarts on the first run of each month, and the hand run into a folder, which
// writes only to that folder. A pass spans several runs under the request budget, so each keeps its
// fixed list of names and the next one to probe. Logs carry counts only.
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { LoadedRecordsFiles } from '../lib/data-files-records.ts';
import { LEGISTAR_CLIENT_NAME } from '../lib/data-files-local.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { DataFileError } from '../lib/yaml.ts';
import { UnitTypeError, unitKind } from '../stages/base/listing.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { LISTING_EDITION, readParsedListing } from '../sources/census-gus.ts';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import { DatasetFileMissingError } from '../sources/dataset.ts';
import {
  DISCOVERY_BUDGET,
  DISCOVERY_OPENER,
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
import { writeRecordsState } from './io.ts';
import { BudgetExhausted, chooseMainBody, withRequestBudget } from './local-client.ts';
import { LOCAL_RUN_REQUEST_BUDGET } from './local-constants.ts';

// The municipal and county name forms are the data lane reader's.
export { probeNames, registrableLabel };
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

// --- the universe (D-945) ---

/** The listing columns the universe reads. */
export type DiscoveryListingRow = Pick<
  ParsedListingRow,
  | 'tab'
  | 'pid6'
  | 'unit_name'
  | 'unit_type'
  | 'state'
  | 'population'
  | 'school_enrollment'
  | 'function_name'
  | 'web_address'
>;

/** A name to probe and the government it was derived from. */
export type DiscoveryName = { readonly name: string; readonly pid6: string };

/** The universe's classes, in the order they are probed. */
export const DISCOVERY_CLASSES = [
  'county',
  'municipality',
  'school_district',
  'special_district',
] as const;
export type DiscoveryClass = (typeof DISCOVERY_CLASSES)[number];

/** The smallest county and municipality or township by people, and school district by students. */
export const DISCOVERY_MIN_SIZE = Object.freeze({
  county: 25_000,
  municipality: 5_000,
  school_district: 5_000,
});

/**
 * The listing's function codes of the special districts discovery probes when their website is
 * validated: transit, utility, water, hospital, port and fire districts.
 */
export const DISCOVERY_DISTRICT_FUNCTIONS: ReadonlyMap<string, string> = new Map([
  ['24', 'fire'], // local fire protection
  ['40', 'hospital'], // hospitals
  ['87', 'port'], // sea and inland port facilities
  ['91', 'water'], // water supply utility
  ['92', 'utility'], // electric power utility
  ['93', 'utility'], // gas supply utility
  ['94', 'transit'], // public mass transit utility
  ['96', 'fire'], // fire protection and water supply
  ['97', 'water'], // natural resources and water supply
  ['98', 'water'], // sewerage and water supply
]);

/** A listing `FUNCTION_NAME` (`24 - LOCAL FIRE PROTECTION`) as its two-digit code; null when none. */
function functionCode(value: string | null): string | null {
  const match = /^\s*(\d{1,2})\s*-/.exec(value ?? '');
  return match?.[1] === undefined ? null : match[1].padStart(2, '0');
}

type Classified = {
  readonly row: DiscoveryListingRow;
  readonly cls: DiscoveryClass;
  readonly kind: 'county' | 'municipality' | 'township' | 'school_district' | 'special_district';
  readonly size: number | null;
};

/** A row's class and size when the universe holds it; null when it does not. */
function classify(
  row: DiscoveryListingRow,
  websites: ReadonlyMap<string, string>,
): Classified | null {
  if (row.state === null) return null;
  let kind: ReturnType<typeof unitKind>;
  try {
    kind = unitKind(row);
  } catch (error) {
    if (error instanceof UnitTypeError) return null;
    throw error;
  }
  const atLeast = (min: number, size: number | null): boolean => size !== null && size >= min;
  switch (kind) {
    case 'county':
      return atLeast(DISCOVERY_MIN_SIZE.county, row.population)
        ? { row, cls: 'county', kind, size: row.population }
        : null;
    case 'city':
    case 'township':
      return atLeast(DISCOVERY_MIN_SIZE.municipality, row.population)
        ? {
            row,
            cls: 'municipality',
            kind: kind === 'city' ? 'municipality' : 'township',
            size: row.population,
          }
        : null;
    case 'school_district':
      // Independent school districts only: a dependent school system is its parent's.
      return row.tab === 'School District' &&
        atLeast(DISCOVERY_MIN_SIZE.school_district, row.school_enrollment)
        ? { row, cls: 'school_district', kind, size: row.school_enrollment }
        : null;
    case 'special_district': {
      const code = functionCode(row.function_name);
      return code !== null && DISCOVERY_DISTRICT_FUNCTIONS.has(code) && websites.has(row.pid6)
        ? { row, cls: 'special_district', kind, size: row.population }
        : null;
    }
  }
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
const DISTRICT_PHRASES = ['school district', 'public schools'] as const;
const DISTRICT_WORDS: ReadonlySet<string> = new Set(['unified', 'independent', 'usd', 'isd']);

/**
 * A district's name folded as a municipality's (lower case, accents removed, `&` as `and`, other
 * punctuation removed), with `school district`, `public schools`, `unified`, `independent`, `usd`
 * and `isd` dropped, then a leading `city of` (and the like) and a trailing `city` (and the like).
 */
export function districtWords(name: string): string[] {
  const folded = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replaceAll('&', ' and ')
    .replace(/\s/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/ +/g, ' ')
    .trim();
  let spaced = ` ${folded} `;
  for (const phrase of DISTRICT_PHRASES) {
    while (spaced.includes(` ${phrase} `)) spaced = spaced.replace(` ${phrase} `, ' ');
  }
  let words = spaced
    .trim()
    .split(' ')
    .filter((word) => word !== '' && !DISTRICT_WORDS.has(word));
  if (words.length > 2 && LEADING_WORDS.has(`${words[0] ?? ''} ${words[1] ?? ''}`)) {
    words = words.slice(2);
  }
  if (words.length > 1 && TRAILING_WORDS.has(words.at(-1) ?? '')) {
    words = words.slice(0, -1);
  }
  return words;
}

/** The registrable labels of a government's validated website, then of its listed web address. */
function siteLabels(row: DiscoveryListingRow, websites: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const address of [websites.get(row.pid6) ?? null, row.web_address]) {
    const label = address === null ? null : registrableLabel(address);
    if (label !== null) out.push(label);
  }
  return out;
}

/**
 * The names a government of the universe gives: a county, municipality or township its forms of
 * `probeNames`; a school district `<name>`, `<name>schools`, `<name>usd` and `<name>isd`; a
 * special district `<name>`; each then the registrable label of its website.
 */
function unitNames(unit: Classified, websites: ReadonlyMap<string, string>): string[] {
  const { row } = unit;
  let forms: string[];
  switch (unit.kind) {
    case 'county':
    case 'municipality':
    case 'township':
      forms = probeNames({
        pid6: row.pid6,
        name: row.unit_name,
        kind: unit.kind,
        state: row.state ?? '',
        population: row.population,
        webAddress: null,
      });
      break;
    case 'school_district': {
      const name = districtWords(row.unit_name).join('');
      forms = name === '' ? [] : [name, `${name}schools`, `${name}usd`, `${name}isd`];
      break;
    }
    case 'special_district': {
      const name = districtWords(row.unit_name).join('');
      forms = name === '' ? [] : [name];
      break;
    }
  }
  return [...forms, ...siteLabels(row, websites)];
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The universe's names (D-945): counties of 25,000 people or more, then municipalities and
 * townships of 5,000 or more, then independent school districts of 5,000 students or more, then
 * special districts of `DISCOVERY_DISTRICT_FUNCTIONS` whose website `websites` (by PID6) holds as
 * validated; largest first within each class (a size not known last), then by PID6. A name outside
 * `LEGISTAR_CLIENT_NAME`, or given already, is dropped.
 */
export function discoveryUniverse(
  census: Iterable<DiscoveryListingRow>,
  websites: ReadonlyMap<string, string>,
): DiscoveryName[] {
  const units: Classified[] = [];
  for (const row of census) {
    const unit = classify(row, websites);
    if (unit !== null) units.push(unit);
  }
  const rank = (cls: DiscoveryClass): number => DISCOVERY_CLASSES.indexOf(cls);
  units.sort(
    (a, b) =>
      rank(a.cls) - rank(b.cls) ||
      (b.size ?? -1) - (a.size ?? -1) ||
      byteOrder(a.row.pid6, b.row.pid6),
  );
  const seen = new Set<string>();
  const out: DiscoveryName[] = [];
  for (const unit of units) {
    for (const name of unitNames(unit, websites)) {
      if (!LEGISTAR_CLIENT_NAME.test(name) || seen.has(name)) continue;
      seen.add(name);
      out.push({ name, pid6: unit.row.pid6 });
    }
  }
  return out;
}

const WebsiteRowSchema = z.object({
  census_id: z.string().nullable(),
  website: z.string().nullable(),
});

/**
 * The validated websites of every state's governments by PID6, from stage 1's `jurisdictions`
 * (PIPE-base-load step 10); a state with no output gives none.
 */
export async function readValidatedWebsites(ctx: RunContext): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const state of PIPELINE_STATES) {
    const rows = await loadStageRows(
      ctx,
      's01-base',
      state.code,
      'jurisdictions',
      WebsiteRowSchema,
    );
    for (const row of rows ?? []) {
      if (row.census_id !== null && row.website !== null) out.set(row.census_id, row.website);
    }
  }
  return out;
}

/** The pass's fixed list: the universe's names, the listed clients, the file's names; repeats dropped. */
export function discoverNames(
  universe: readonly DiscoveryName[],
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
  for (const entry of universe) add(entry);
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

/** The Census listing's rows the universe reads; null when the listing is not in the bucket. */
async function readListingRows(ctx: RunContext): Promise<DiscoveryListingRow[] | null> {
  const rows: DiscoveryListingRow[] = [];
  try {
    for await (const row of readParsedListing(ctx, LISTING_EDITION)) {
      rows.push({
        tab: row.tab,
        pid6: row.pid6,
        unit_name: row.unit_name,
        unit_type: row.unit_type,
        state: row.state,
        population: row.population,
        school_enrollment: row.school_enrollment,
        function_name: row.function_name,
        web_address: row.web_address,
      });
    }
  } catch (error) {
    if (error instanceof DatasetFileMissingError) return null;
    throw error;
  }
  return rows;
}

/** The number of governments the universe's names come from. */
function universeSize(universe: readonly DiscoveryName[]): number {
  return new Set(universe.map((entry) => entry.pid6)).size;
}

const CENSUS_JURISDICTION = /^census:(\d{6})$/;

type Listed = { readonly entry: NameEntry; readonly scope: string | null };

/** The Legistar clients of `data/records/legistar-clients.yaml`, with the PID6 and scope of each. */
function listedClients(root: string): Listed[] {
  return listedClientsOf(loadRecordsFiles(root));
}

/** `listedClients` of loaded records files. */
function listedClientsOf(files: Pick<LoadedRecordsFiles, 'bodies' | 'legistarClients'>): Listed[] {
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
  const units = await readListingRows(ctx);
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
  const universe = discoveryUniverse(units, await readValidatedWebsites(ctx));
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
    universe: universeSize(universe),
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

// --- the monthly pass in the bucket (D-945) ---

/** At most this many of a daily run's requests go to the month's discovery pass. */
export const LOCAL_DISCOVERY_DAILY_MAX = DISCOVERY_BUDGET;

/** Names probed between two saves of the monthly pass. */
const SAVE_EVERY = 200;

const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const ClientName = z.string().regex(LEGISTAR_CLIENT_NAME);

/** `pipeline-state/records/legistar-discovery/progress.json`. */
export const DISCOVERY_PROGRESS_KEY = `${RECORDS_PREFIXES.state}legistar-discovery/progress.json`;

/** The month's pass: its fixed list of names, the next one to probe and whether it is done. */
export const MonthlyProgressSchema = z
  .strictObject({
    version: z.literal(1),
    month: MONTH,
    names: z.array(ClientName),
    next: COUNT,
    done: z.boolean(),
  })
  .refine((progress) => progress.next <= progress.names.length, {
    message: 'next is past the last name',
    path: ['next'],
  });
export type MonthlyProgress = z.infer<typeof MonthlyProgressSchema>;

/** One answer the month keeps: every listed client's, and every answer that is not `not_client`. */
export const MonthlyProbeSchema = z.strictObject({
  name: ClientName,
  pid6: PID6.nullable(),
  listed: z.boolean(),
  answer: z.enum(PROBE_ANSWERS),
  status: z.int().nullable(),
  client: DiscoverClientSchema.nullable(),
});
export type MonthlyProbe = z.infer<typeof MonthlyProbeSchema>;

/** `reports/records/discovery/<YYYY-MM>/probes.json`: the month's answers so far. */
export const MonthlyProbesSchema = z.strictObject({
  version: z.literal(1),
  month: MONTH,
  answers: answerCounts,
  probes: z.array(MonthlyProbeSchema),
});
export type MonthlyProbes = z.infer<typeof MonthlyProbesSchema>;

/** A listed client that now answers "not a client", has no recent events or needs a token. */
const DepartedSchema = z.strictObject({
  client: ClientName,
  answer: z.enum(PROBE_ANSWERS),
  status: z.enum(CLIENT_STATUSES).nullable(),
});

/**
 * `reports/records/discovery/<YYYY-MM>/findings.json`: the month's new clients, departed clients
 * and token clients; `complete` is false for a pass the next month replaced before it finished.
 */
export const DiscoveryFindingsSchema = z.strictObject({
  version: z.literal(1),
  month: MONTH,
  complete: z.boolean(),
  written_at: IsoInstantSchema,
  names: COUNT,
  probed: COUNT,
  answers: answerCounts,
  new_clients: z.array(DiscoverClientSchema),
  departed: z.array(DepartedSchema),
  token_clients: z.array(ClientName),
});
export type DiscoveryFindings = z.infer<typeof DiscoveryFindingsSchema>;

/** `reports/records/discovery/<YYYY-MM>/`. */
function monthPrefix(month: string): string {
  return `${RECORDS_PREFIXES.reports}discovery/${month}/`;
}

/** `reports/records/discovery/<YYYY-MM>/probes.json`. */
export function discoveryProbesKey(month: string): string {
  return `${monthPrefix(month)}probes.json`;
}

/** `reports/records/discovery/<YYYY-MM>/findings.json`. */
export function discoveryFindingsKey(month: string): string {
  return `${monthPrefix(month)}findings.json`;
}

function emptyProbes(month: string): MonthlyProbes {
  return {
    version: 1,
    month,
    answers: tally(PROBE_ANSWERS, []),
    probes: [],
  };
}

const GONE: ReadonlySet<string> = new Set(['not_client', 'token_required', 'events_not_public']);

/** The findings of a month's answers: new clients, departed clients and token clients. */
export function monthFindings(
  progress: MonthlyProgress,
  kept: MonthlyProbes,
  complete: boolean,
  writtenAt: string,
): DiscoveryFindings {
  const newClients: DiscoverClient[] = [];
  const departed: z.infer<typeof DepartedSchema>[] = [];
  const tokens: string[] = [];
  for (const probe of kept.probes) {
    if (probe.answer === 'token_required') tokens.push(probe.name);
    if (probe.listed) {
      const status = probe.client?.status ?? null;
      if (GONE.has(probe.answer) || status === 'no_recent_events') {
        departed.push({ client: probe.name, answer: probe.answer, status });
      }
    } else if (probe.answer === 'ok' && probe.client !== null) {
      newClients.push(probe.client);
    }
  }
  return DiscoveryFindingsSchema.parse({
    version: 1,
    month: progress.month,
    complete,
    written_at: writtenAt,
    names: progress.names.length,
    probed: progress.next,
    answers: kept.answers,
    new_clients: newClients,
    departed,
    token_clients: tokens,
  });
}

export type MonthlyDiscoveryStop =
  'done' | 'done_before' | 'budget' | 'refused' | 'census_gus_missing';

export type MonthlyDiscoveryResult = {
  readonly stopped: MonthlyDiscoveryStop;
  readonly month: string;
  readonly next: number;
  readonly total: number;
  readonly probed: number;
  readonly clients: number;
  readonly requests: number;
};

export type MonthlyDiscoveryOptions = {
  /** The records files: the listed clients are re-checked after the universe. */
  readonly files: Pick<LoadedRecordsFiles, 'bodies' | 'legistarClients'>;
  /** Requests to the Legistar host this pass may make in the run. */
  readonly budget: number;
  /** Ask `DISCOVERY_OPENER` before the first probe: the run has not yet requested the host. */
  readonly openHost: boolean;
};

/**
 * Continues the month's discovery pass in the bucket (PIPE-records-legistar steps 1 and 7, D-945)
 * within `budget` requests. On the first run of a month (or with no pass yet) the names are rebuilt
 * from the Census listing, the validated websites and the listed clients, with `next` 0; the pass
 * a new month replaces before it finished has its findings written as not complete. A month whose
 * pass is done makes no request. Each run probes from `next` and checks each client found, keeping
 * every listed client's answer and every answer that is not `not_client` in the month's
 * `probes.json`, written before `progress.json`; the last name writes the month's `findings.json`
 * and marks the pass done. The budget or the day's count stops the run with `next` saved; a host
 * the fetcher refuses stops it the same way and is reported.
 */
export async function continueMonthlyDiscovery(
  ctx: RunContext,
  opts: MonthlyDiscoveryOptions,
): Promise<MonthlyDiscoveryResult> {
  const month = ctx.today.slice(0, 7);
  const counts = { probed: 0, clients: 0, requests: 0 };
  const ended = (
    stopped: MonthlyDiscoveryStop,
    progress: MonthlyProgress | null,
  ): MonthlyDiscoveryResult => {
    const result = {
      stopped,
      month,
      next: progress?.next ?? 0,
      total: progress?.names.length ?? 0,
      ...counts,
    };
    ctx.log.info('local_discover.monthly', { ...result });
    return result;
  };
  let progress = await ctx.bucket.getJson(DISCOVERY_PROGRESS_KEY, MonthlyProgressSchema);
  if (progress !== null && progress.month === month && progress.done) {
    return ended('done_before', progress);
  }
  const fresh = progress === null || progress.month !== month;
  const rows = await readListingRows(ctx);
  if (rows === null && fresh) {
    ctx.log.error('census_gus_missing', {});
    return ended('census_gus_missing', progress);
  }
  const listed = listedClientsOf(opts.files);
  const universe = rows === null ? [] : discoveryUniverse(rows, await readValidatedWebsites(ctx));
  let kept: MonthlyProbes;
  if (progress === null || fresh) {
    if (progress !== null && !progress.done) {
      const before = await ctx.bucket.getJson(
        discoveryProbesKey(progress.month),
        MonthlyProbesSchema,
      );
      const findings = monthFindings(
        progress,
        before ?? emptyProbes(progress.month),
        false,
        ctx.now.toISOString(),
      );
      await ctx.bucket.putJson(
        discoveryFindingsKey(progress.month),
        findings,
        DiscoveryFindingsSchema,
      );
    }
    progress = {
      version: 1,
      month,
      names: discoverNames(
        universe,
        listed.map((client) => client.entry),
        [],
      ).map((entry) => entry.name),
      next: 0,
      done: false,
    };
    kept = emptyProbes(month);
    await ctx.bucket.putJson(discoveryProbesKey(month), kept, MonthlyProbesSchema);
    await writeRecordsState(ctx, DISCOVERY_PROGRESS_KEY, [progress], MonthlyProgressSchema);
  } else {
    kept =
      (await ctx.bucket.getJson(discoveryProbesKey(month), MonthlyProbesSchema)) ??
      emptyProbes(month);
  }

  const listedNames = new Set(listed.map((client) => client.entry.name));
  const pid6Of = new Map<string, string | null>();
  for (const client of listed) pid6Of.set(client.entry.name, client.entry.pid6);
  for (const entry of universe) pid6Of.set(entry.name, entry.pid6);
  const unitState = new Map((rows ?? []).map((row) => [row.pid6, row.state]));
  const listedScope = new Map(listed.map((client) => [client.entry.name, client.scope]));
  const stateOf = (entry: NameEntry): string | null =>
    (entry.pid6 === null ? undefined : unitState.get(entry.pid6)) ??
    listedScope.get(entry.name) ??
    null;

  let current: MonthlyProgress = progress;
  let probes: MonthlyProbe[] = [...kept.probes];
  const answers = { ...kept.answers };
  const save = async (): Promise<void> => {
    // A name probed again after a lost save replaces its earlier answer.
    const byName = new Map(probes.map((probe) => [probe.name, probe]));
    probes = [...byName.values()];
    kept = { version: 1, month, answers: { ...answers }, probes };
    await ctx.bucket.putJson(discoveryProbesKey(month), kept, MonthlyProbesSchema);
    await writeRecordsState(ctx, DISCOVERY_PROGRESS_KEY, [current], MonthlyProgressSchema);
  };

  const { ctx: run, budget: hostBudget } = withRequestBudget(ctx, opts.budget);
  let stopped: Stop | null = null;
  if (opts.openHost && current.next < current.names.length) {
    try {
      await legistarProbe(run, DISCOVERY_OPENER);
    } catch (error) {
      stopped = stopFor(error);
      if (stopped === null && !(error instanceof LegistarError)) throw error;
    }
  }
  let unsaved = 0;
  while (stopped === null && current.next < current.names.length) {
    const name = current.names[current.next];
    if (name === undefined) break;
    const entry: NameEntry = { name, pid6: pid6Of.get(name) ?? null };
    const one = await discoverOne(run, entry, stateOf(entry));
    if (one.kind === 'stop') {
      stopped = one.reason;
      break;
    }
    answers[one.probe.answer] += 1;
    const listedName = listedNames.has(name);
    if (listedName || one.probe.answer !== 'not_client') {
      probes.push({
        name,
        pid6: entry.pid6,
        listed: listedName,
        answer: one.probe.answer,
        status: one.probe.status,
        client: one.client,
      });
    }
    counts.probed += 1;
    if (one.client !== null) counts.clients += 1;
    current = { ...current, next: current.next + 1 };
    unsaved += 1;
    if (unsaved >= SAVE_EVERY) {
      await save();
      unsaved = 0;
    }
  }
  counts.requests = opts.budget - hostBudget.remaining(LEGISTAR_HOST);
  if (stopped !== null) {
    await save();
    return ended(stopped, current);
  }
  await save();
  const findings = monthFindings(current, kept, true, ctx.now.toISOString());
  await ctx.bucket.putJson(discoveryFindingsKey(month), findings, DiscoveryFindingsSchema);
  current = { ...current, done: true };
  await writeRecordsState(ctx, DISCOVERY_PROGRESS_KEY, [current], MonthlyProgressSchema);
  return ended('done', current);
}

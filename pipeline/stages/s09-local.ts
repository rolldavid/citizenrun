// Stage 9b (PIPE-local-bodies, D-945: daily): local officeholders, vacancy statements and meeting
// times from the office records and events of each discovered Legistar client's main body, local
// mayors and county executives from Wikidata `P39`, and their Commons photos (D-333, D-942).
// One process a day spends at most 700 requests on webapi.legistar.com (D-770); clients
// are read oldest first, and a client not read today keeps the holders of its stored records.
import { BOfficeSchema, BPersonSchema } from '@citizenrun/shared';
import type {
  BOffice,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  MeetingTime,
  PhotoRecord,
} from '@citizenrun/shared';
import { z } from 'zod';
import { ConflictRowSchema, writeConflicts } from '../lib/conflicts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { loadLegistarDiscovery } from '../lib/data-files-local.ts';
import type { LegistarDiscovery, LegistarDiscoveryClient } from '../lib/data-files-local.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import type { FetchRequest, Fetcher } from '../lib/fetch/types.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { stateByCode } from '../lib/states.ts';
import { DatasetFileMissingError } from '../sources/dataset.ts';
import { LISTING_DATASET, readParsedListing } from '../sources/census-gus.ts';
import {
  LEGISTAR_HOST,
  LEGISTAR_PERSONS_PER_CALL,
  LegistarError,
  legistarBodies,
  legistarEvents,
  legistarOfficeRecords,
  legistarPersons,
  legistarUrl,
} from '../sources/legistar.ts';
import type { LegistarEvent, LegistarPerson } from '../sources/legistar.ts';
import { WikidataQueryError, wikidataLocalHolders } from '../sources/wikidata-local.ts';
import type { LocalPositionHolder } from '../sources/wikidata-local.ts';
import {
  LOCAL_HOLDER_COUNTS,
  isCurrentRecord,
  isRecentlyEnded,
  localHolders,
} from './local/holders.ts';
import type {
  LocalConflictReview,
  LocalHoldersOutput,
  LocalPersonNames,
  LocalWikidataHolder,
  VacancyRow,
} from './local/holders.ts';
import {
  ROLE_TYPE,
  SEAT_TYPE,
  isNonMemberRecord,
  isVacancyRecord,
  mainBody,
  matchRecord,
  officeLabel,
} from './local/match.ts';
import type { LocalOffice } from './local/match.ts';
import { meetingClasses, meetingTimes } from './local/meetings.ts';
import { localAssetRows, localPhotos, localPhotosDetail } from './local/photos.ts';
import type { LocalPhotoRequest } from './local/photos.ts';
import {
  mergeById,
  readClientState,
  readingOrder,
  storedEvent,
  storedRecord,
  writeClientState,
} from './local/state.ts';
import type { LegistarClientState } from './local/state.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { StageFileInvalid, listStageStates, loadStageRows } from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';

export const S09_LOCAL_FILES = {
  people: 'people',
  personAliases: 'person_aliases',
  officeholders: 'officeholders',
  facts: 'facts',
  vacancies: 'vacancies',
  assets: 'assets',
} as const;

/** The process's requests to webapi.legistar.com on its UTC day (D-770). */
export const LOCAL_REQUEST_BUDGET = 700;

/** The counts the stage reports (PIPE-local-bodies "Outputs"), totalled over the process. */
export const LOCAL_COUNTS = [
  'clients',
  'clients_read',
  'holders_legistar',
  'holders_wikidata',
  'holders_both',
  'holder_conflict',
  'seat_unknown',
  'no_office',
  'vacancy_statements',
  'meeting_times',
  'photos',
  'requests_legistar',
] as const;

const WIKIDATA_SOURCE_URL = 'https://query.wikidata.org/';
const LEGISTAR_SOURCE_URL = `https://${LEGISTAR_HOST}/`;
const MS_PER_DAY = 86_400_000;
const WINDOW_DAYS = 365;
const LOCAL_KINDS: ReadonlySet<OfficeRefRow['jurisdiction_kind']> = new Set([
  'city',
  'county',
  'township',
]);

// --- the request budget ---

/** The process has spent its request budget on the host. */
export class LocalBudgetSpent extends Error {
  override readonly name = 'LocalBudgetSpent';
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The fetcher with a count of the requests to `host`: one past `budget` throws LocalBudgetSpent and
 * is never sent. Requests to other hosts pass through uncounted.
 */
export function withRequestBudget(
  inner: Fetcher,
  host: string,
  budget: number,
): { readonly fetcher: Fetcher; readonly used: () => number } {
  let used = 0;
  const spend = (req: FetchRequest): void => {
    if (hostOf(req.url) !== host) {
      return;
    }
    if (used >= budget) {
      throw new LocalBudgetSpent('the process has spent its request budget on the host');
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

/** Why the process stops reading clients: its budget, the day's count, or a host the fetcher refuses. */
type Stop =
  | 'budget'
  | 'daily_cap'
  | 'blocked_host'
  | 'election_night'
  | 'election_night_pace'
  | 'not_https'
  | 'retry_later';

function stopFor(error: unknown): Stop | null {
  if (error instanceof LocalBudgetSpent) {
    return 'budget';
  }
  if (error instanceof LegistarError) {
    switch (error.reason) {
      case 'daily_cap':
      case 'blocked_host':
      case 'election_night':
      case 'election_night_pace':
      case 'not_https':
      case 'retry_later':
        return error.reason;
      // The browser path's per-host cap is a cap like the daily one.
      case 'host_cap':
        return 'daily_cap';
      // A browser URL this run cannot read stops the host like a block (D-1005).
      case 'needs_browser':
      case 'local_only':
      case 'terms_unread':
        return 'blocked_host';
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

// --- the process ---

type ProcessRun = {
  readonly budget: ReturnType<typeof withRequestBudget>;
  stop: Stop | null;
  readonly totals: Record<string, number>;
  readonly listings: Map<string, Promise<ReadonlyMap<string, UnitFips>>>;
};

type UnitFips = { readonly place: string | null; readonly county: string | null };

// One budget and one set of totals for every state the process runs (D-770: one process a day).
const runs = new WeakMap<RunContext, ProcessRun>();

function processRun(ctx: RunContext, budget: number): ProcessRun {
  let run = runs.get(ctx);
  if (run === undefined) {
    run = {
      budget: withRequestBudget(ctx.fetcher, LEGISTAR_HOST, budget),
      stop: null,
      totals: Object.fromEntries(LOCAL_COUNTS.map((name) => [name, 0])),
      listings: new Map(),
    };
    runs.set(ctx, run);
  }
  return run;
}

/** The counts of PIPE-local-bodies over every state this process has run with `ctx`; zeros when none has run. */
export function localRunCounts(
  ctx: RunContext,
): Readonly<Record<(typeof LOCAL_COUNTS)[number], number>> {
  const totals = runs.get(ctx)?.totals ?? {};
  return Object.fromEntries(LOCAL_COUNTS.map((name) => [name, totals[name] ?? 0])) as Record<
    (typeof LOCAL_COUNTS)[number],
    number
  >;
}

// --- inputs ---

function dayBefore(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00.000Z`) - days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

function isMonday(today: string): boolean {
  return new Date(`${today}T00:00:00.000Z`).getUTCDay() === 1;
}

async function rowsOf<T>(
  ctx: RunContext,
  stage: 's04-expand' | 's02-known' | 's09-local',
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<readonly T[]> {
  try {
    return (await loadStageRows(ctx, stage, state, name, schema)) ?? [];
  } catch (error) {
    if (error instanceof StageFileInvalid) {
      ctx.log.warn('local.input_unreadable', { stage, state, file: name });
      return [];
    }
    throw error;
  }
}

/** The state's local offices (cities, counties, townships) by jurisdiction key, each once. */
export function localOffices(
  refs: readonly OfficeRefRow[],
  offices: readonly Pick<BOffice, 'source_key' | 'title'>[],
): ReadonlyMap<string, readonly LocalOffice[]> {
  const titles = new Map(offices.map((office) => [office.source_key, office.title]));
  const out = new Map<string, LocalOffice[]>();
  const seen = new Set<string>();
  for (const ref of refs) {
    if (!LOCAL_KINDS.has(ref.jurisdiction_kind) || seen.has(ref.slug)) {
      continue;
    }
    seen.add(ref.slug);
    const list = out.get(ref.jurisdiction_key) ?? [];
    list.push({
      slug: ref.slug,
      officeTypeId: ref.office_type_id,
      jurisdictionKind: ref.jurisdiction_kind,
      label: officeLabel(titles.get(ref.slug) ?? null, ref.district_key),
    });
    out.set(ref.jurisdiction_key, list);
  }
  return out;
}

/**
 * The Census listing edition the state's local units were built from: stage 1 downloads the listing
 * and records its edition in `s01-base/_meta.json`; `s04-expand/_meta.json` is read when stage 1's
 * meta names none. Undefined when neither does.
 */
export async function listingEdition(ctx: RunContext, state: string): Promise<string | undefined> {
  for (const stage of ['s01-base', 's04-expand'] as const) {
    const edition = (await readStageMeta(ctx.bucket, stage, state))?.datasets[LISTING_DATASET]
      ?.edition;
    if (edition !== undefined) {
      return edition;
    }
  }
  return undefined;
}

/** The place and county FIPS codes of the listing's units, by PID6, read once per edition. */
function listingFips(
  ctx: RunContext,
  run: ProcessRun,
  edition: string,
): Promise<ReadonlyMap<string, UnitFips>> {
  let pending = run.listings.get(edition);
  if (pending === undefined) {
    pending = (async () => {
      const out = new Map<string, UnitFips>();
      for await (const row of readParsedListing(ctx, edition)) {
        out.set(row.pid6, {
          place: row.fips_place === null ? null : `${row.fips_state}${row.fips_place}`,
          county: row.fips_county === null ? null : `${row.fips_state}${row.fips_county}`,
        });
      }
      return out;
    })();
    run.listings.set(edition, pending);
  }
  return pending;
}

/**
 * Each Wikidata holder placed on its unit's office: a place's holder on the city's `mayor` office,
 * a county's on its `county-executive` office (PIPE-local-bodies step 6). A unit with no such office, or several,
 * places none.
 */
export function placeWikidataHolders(
  holders: readonly LocalPositionHolder[],
  officesByJurisdiction: ReadonlyMap<string, readonly LocalOffice[]>,
  fips: ReadonlyMap<string, UnitFips>,
): {
  readonly placed: ReadonlyMap<string, readonly LocalWikidataHolder[]>;
  readonly counts: { readonly wikidata_no_office: number; readonly wikidata_ambiguous: number };
} {
  const byUnit = new Map<string, { jurisdiction: string; slugs: string[] }[]>();
  for (const [jurisdiction, offices] of officesByJurisdiction) {
    const pid6 = /^census:(\d{6})$/.exec(jurisdiction)?.[1];
    const codes = pid6 === undefined ? undefined : fips.get(pid6);
    const kind = offices[0]?.jurisdictionKind;
    if (codes === undefined || kind === undefined) {
      continue;
    }
    const unit =
      kind === 'city' && codes.place !== null
        ? { key: `place:${codes.place}`, type: ROLE_TYPE.mayor }
        : kind === 'county' && codes.county !== null
          ? { key: `county:${codes.county}`, type: ROLE_TYPE.county_executive }
          : null;
    if (unit === null) {
      continue;
    }
    const slugs = offices.filter((office) => office.officeTypeId === unit.type).map((o) => o.slug);
    if (slugs.length === 0) {
      continue;
    }
    const list = byUnit.get(unit.key) ?? [];
    list.push({ jurisdiction, slugs });
    byUnit.set(unit.key, list);
  }
  const placed = new Map<string, LocalWikidataHolder[]>();
  let noOffice = 0;
  let ambiguous = 0;
  for (const holder of holders) {
    const found = byUnit.get(`${holder.unitKind}:${holder.unitFips}`) ?? [];
    const [only] = found;
    if (only === undefined) {
      noOffice += 1;
      continue;
    }
    const [slug] = only.slugs;
    if (found.length > 1 || only.slugs.length > 1 || slug === undefined) {
      ambiguous += 1;
      continue;
    }
    const list = placed.get(only.jurisdiction) ?? [];
    list.push({ officeKey: slug, holder });
    placed.set(only.jurisdiction, list);
  }
  return { placed, counts: { wikidata_no_office: noOffice, wikidata_ambiguous: ambiguous } };
}

// --- one client ---

type ClientRead = {
  readonly state: LegistarClientState;
  readonly persons: ReadonlyMap<string, LegistarPerson>;
};

/**
 * Whether a failed events read is an answer from the API (events not public, a token required, a
 * 400, 403 or other error status): the client's office records still stand, and its meeting times
 * stay unknown.
 */
function eventsUnanswered(error: unknown): error is LegistarError {
  return error instanceof LegistarError && error.reason === 'answer';
}

/** The ids of the persons whose records can give a holder (current or ended within 400 days). */
function holderPersonIds(
  state: LegistarClientState,
  today: string,
  offices: readonly LocalOffice[],
): string[] {
  const ids = new Set<string>();
  for (const record of state.records) {
    if (
      (isCurrentRecord(record, today) || isRecentlyEnded(record, today)) &&
      !isVacancyRecord(record) &&
      !isNonMemberRecord(record) &&
      !('unmatched' in matchRecord(record, offices))
    ) {
      ids.add(record.personId);
    }
  }
  return [...ids];
}

/**
 * PIPE-local-bodies steps 1, 2 and 7: the reads for one client: `Bodies` weekly (Mondays) and on the first run, the
 * main body's office records and events whole on the first run and on Mondays, otherwise those
 * changed since the last run merged into the stored lists, and the names of persons not yet known.
 * Throws LocalBudgetSpent or a LegistarError; the stored state is then left as it was.
 */
async function readClient(
  ctx: RunContext,
  client: string,
  stored: LegistarClientState,
  knownNames: ReadonlySet<string>,
  offices: readonly LocalOffice[],
): Promise<ClientRead> {
  const today = ctx.today;
  const nowIso = ctx.now.toISOString();
  const monday = isMonday(today);
  const from = dayBefore(today, WINDOW_DAYS);
  let next: LegistarClientState = { ...stored };
  let allEvents: readonly LegistarEvent[] | null = null;
  let unanswered: LegistarError | null = null;
  if (
    next.main_body_id === null ||
    next.bodies_checked_on === null ||
    (monday && next.bodies_checked_on !== today)
  ) {
    const bodies = await legistarBodies(ctx, client);
    const kept =
      next.main_body_id !== null &&
      bodies.some((body) => body.id === next.main_body_id && body.active);
    if (!kept) {
      // With no events answered, the main body is chosen by its name alone.
      try {
        allEvents = await legistarEvents(ctx, client, { bodyId: null, from, before: null });
      } catch (error) {
        if (!eventsUnanswered(error)) {
          throw error;
        }
        unanswered = error;
      }
      const counts = new Map<string, number>();
      for (const event of allEvents ?? []) {
        counts.set(event.bodyId, (counts.get(event.bodyId) ?? 0) + 1);
      }
      const chosen = mainBody(bodies, counts);
      if (chosen !== next.main_body_id) {
        next = {
          ...next,
          main_body_id: chosen,
          records: [],
          records_modified_since: null,
          records_full_on: null,
          events: [],
          events_modified_since: null,
          events_full_on: null,
        };
      }
    }
    next = { ...next, bodies_checked_on: today };
  }
  const main = next.main_body_id;
  if (main === null) {
    return { state: { ...next, processed_on: today, processed_at: nowIso }, persons: new Map() };
  }

  if (next.records_full_on === null || (monday && next.records_full_on !== today)) {
    const rows = await legistarOfficeRecords(ctx, client, main);
    next = {
      ...next,
      records: mergeById([], rows.map(storedRecord), (row) => row.recordId),
      records_full_on: today,
    };
  } else {
    const rows = await legistarOfficeRecords(ctx, client, main, {
      modifiedSince: next.records_modified_since,
    });
    next = {
      ...next,
      records: mergeById(next.records, rows.map(storedRecord), (row) => row.recordId),
    };
  }
  next = { ...next, records_modified_since: nowIso };

  if (unanswered === null) {
    try {
      if (next.events_full_on === null || (monday && next.events_full_on !== today)) {
        const rows =
          allEvents?.filter((event) => event.bodyId === main) ??
          (await legistarEvents(ctx, client, { bodyId: main, from, before: null }));
        next = {
          ...next,
          events: mergeById([], rows.map(storedEvent), (row) => row.id),
          events_full_on: today,
        };
      } else {
        const rows = await legistarEvents(ctx, client, {
          bodyId: main,
          from,
          before: null,
          modifiedSince: next.events_modified_since,
        });
        next = { ...next, events: mergeById(next.events, rows.map(storedEvent), (row) => row.id) };
      }
      next = {
        ...next,
        events: next.events.filter((event) => event.date >= from),
        events_modified_since: nowIso,
      };
    } catch (error) {
      if (!eventsUnanswered(error)) {
        throw error;
      }
      unanswered = error;
    }
  }
  if (unanswered !== null) {
    // Events the API does not answer for leave meeting times unknown, never the office records.
    ctx.log.warn('local.events_unanswered', {
      client,
      answer: unanswered.answer.kind,
      status: unanswered.answer.kind === 'error' ? unanswered.answer.status : null,
    });
  }

  const wanted = holderPersonIds(next, today, offices).filter((id) => !knownNames.has(id));
  const persons = new Map<string, LegistarPerson>();
  for (let at = 0; at < wanted.length; at += LEGISTAR_PERSONS_PER_CALL) {
    const batch = wanted.slice(at, at + LEGISTAR_PERSONS_PER_CALL);
    for (const person of await legistarPersons(ctx, client, { ids: batch })) {
      persons.set(person.id, person);
    }
  }
  return { state: { ...next, processed_on: today, processed_at: nowIso }, persons };
}

// --- meeting times ---

const MEETING_ORDER: readonly MeetingTime[] = ['daytime', 'evenings', 'weekends'];

/**
 * PIPE-local-bodies step 7's facts: the body's meeting times on every seat office of the jurisdiction and on the
 * mayor's or county executive's office when a current record of the main body holds it.
 */
function meetingFacts(opts: {
  readonly client: string;
  readonly state: LegistarClientState;
  readonly offices: readonly LocalOffice[];
  readonly officeholders: readonly BOfficeholder[];
  readonly today: string;
}): Fact[] {
  const main = opts.state.main_body_id;
  const checkedAt = opts.state.processed_at;
  const kind = opts.offices[0]?.jurisdictionKind;
  if (main === null || checkedAt === null || kind === undefined) {
    return [];
  }
  const times = meetingTimes(opts.state.events, opts.today);
  if (times === null) {
    return [];
  }
  const classes = meetingClasses(opts.state.events, opts.today);
  const seatType = SEAT_TYPE[kind];
  const roleTypes = new Set(Object.values(ROLE_TYPE));
  const heldByRecord = new Set(
    opts.officeholders
      .filter((row) => row.until === null && row.person_key.startsWith('legistar:'))
      .map((row) => row.office_key),
  );
  const targets = opts.offices.filter(
    (office) =>
      office.officeTypeId === seatType ||
      (roleTypes.has(office.officeTypeId) && heldByRecord.has(office.slug)),
  );
  const bodyName = opts.state.events.find((event) => event.bodyName !== null)?.bodyName ?? null;
  const tally = MEETING_ORDER.map(
    (name) => `${name} ${String(classes.filter((value) => value === name).length)}`,
  ).join(', ');
  const quote =
    `${String(classes.length)} regular meetings${bodyName === null ? '' : ` of ${bodyName}`} ` +
    `from ${dayBefore(opts.today, WINDOW_DAYS - 1)} to ${opts.today}: ${tally}`;
  const sourceUrl = legistarUrl(opts.client, 'Events', { $filter: `EventBodyId eq ${main}` });
  return targets.map((office) =>
    FactSchema.parse({
      table: 'offices',
      key: office.slug,
      field: 'meeting_times',
      value: [...times],
      evidence: {
        kind: 'dataset',
        value: [...times],
        source_url: sourceUrl,
        quote,
        rule_citation: null,
        checked_at: checkedAt,
      },
      origin: 's09-local',
    }),
  );
}

// --- one state ---

export type S09LocalDeps = {
  /** data/legistar-discovery.yaml. */
  readonly loadDiscovery: () => Promise<LegistarDiscovery>;
  /** The process's requests to webapi.legistar.com. */
  readonly budget: number;
};

const ReviewSchema = z.array(
  z.strictObject({
    office_key: z.string(),
    officeholder_key: z.string(),
    legistar_person_key: z.string(),
    legistar_name: z.string(),
    wikidata_qid: z.string(),
    wikidata_label: z.string(),
    wikidata_url: z.string(),
    source_url: z.string(),
  }),
);

/** `reports/people/<run date>/local-conflicts-<ST>.json`: the holders the two sources disagree on. */
export function localConflictsReportKey(today: string, state: string): string {
  return `reports/people/${today}/local-conflicts-${state}.json`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

async function runState(
  ctx: RunContext,
  deps: S09LocalDeps,
  state: string,
  opts: Parameters<StageModule['run']>[2],
): Promise<StageResult> {
  const run = processRun(ctx, deps.budget);
  const usedBefore = run.budget.used();
  const counts: Record<string, number> = {
    ...Object.fromEntries(LOCAL_COUNTS.map((name) => [name, 0])),
    ...Object.fromEntries(LOCAL_HOLDER_COUNTS.map((name) => [name, 0])),
    clients_failed: 0,
    main_body_unknown: 0,
    wikidata_no_office: 0,
    wikidata_ambiguous: 0,
    holder_conflict_refused: 0,
  };
  const add = (from: Readonly<Record<string, number>>): void => {
    for (const [name, value] of Object.entries(from)) {
      counts[name] = (counts[name] ?? 0) + value;
    }
  };

  const discovery = await deps.loadDiscovery();
  const clients = discovery.clients.filter(
    (entry) => entry.answer === 'ok' && entry.state === state,
  );
  counts['clients'] = clients.length;
  const refs = [
    ...(await rowsOf(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)),
    ...(await rowsOf(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)),
  ];
  const officeRows = [
    ...(await rowsOf(ctx, 's04-expand', state, 'offices', BOfficeSchema)),
    ...(await rowsOf(ctx, 's02-known', state, 'offices', BOfficeSchema)),
  ];
  const officesByJurisdiction = localOffices(refs, officeRows);
  const previousPeople = await rowsOf(
    ctx,
    's09-local',
    state,
    S09_LOCAL_FILES.people,
    BPersonSchema,
  );

  // Legistar, oldest client first, inside the process's budget.
  const stored = new Map<string, LegistarClientState>();
  for (const entry of clients) {
    stored.set(entry.client, await readClientState(ctx, entry.client));
  }
  const legistarCtx: RunContext = { ...ctx, fetcher: run.budget.fetcher };
  const read = new Map<string, ClientRead>();
  // A state with no local office yet (no stage 4 output) has nothing to match: its clients wait.
  const reading = officesByJurisdiction.size === 0 ? [] : readingOrder(clients, stored);
  for (const entry of reading) {
    const before = stored.get(entry.client);
    if (run.stop !== null || before === undefined) {
      continue;
    }
    const known = new Set<string>();
    for (const person of previousPeople) {
      const prefix = `legistar:${entry.client}:`;
      if (person.source_key.startsWith(prefix)) {
        known.add(person.source_key.slice(prefix.length));
      }
    }
    try {
      const got = await readClient(
        legistarCtx,
        entry.client,
        before,
        known,
        officesByJurisdiction.get(entry.jurisdiction) ?? [],
      );
      read.set(entry.client, got);
      stored.set(entry.client, got.state);
      counts['clients_read'] = (counts['clients_read'] ?? 0) + 1;
      if (got.state.main_body_id === null) {
        counts['main_body_unknown'] = (counts['main_body_unknown'] ?? 0) + 1;
      }
      if (!opts.dryRun) {
        await writeClientState(ctx, got.state);
      }
    } catch (error) {
      const stop = stopFor(error);
      if (stop !== null) {
        run.stop = stop;
        ctx.log.warn('local.stopped', { state, client: entry.client, reason: stop });
        continue;
      }
      if (error instanceof LegistarError) {
        counts['clients_failed'] = (counts['clients_failed'] ?? 0) + 1;
        ctx.log.warn('local.client_failed', {
          state,
          client: entry.client,
          reason: error.reason,
          answer: error.answer.kind,
        });
        continue;
      }
      throw error;
    }
  }

  // Wikidata, once for the state, when it has a mayor or county executive office.
  const checks: StageResult['checks'][number][] = [];
  const datasets: Record<string, StageResult['datasets'][string]> = {};
  const roleTypes = new Set(Object.values(ROLE_TYPE));
  const wikidataByJurisdiction = new Map<string, readonly LocalWikidataHolder[]>();
  const wanted = [...officesByJurisdiction.values()].some((offices) =>
    offices.some((office) => roleTypes.has(office.officeTypeId)),
  );
  const wikidataAt = ctx.now.toISOString();
  if (wanted) {
    const edition = await listingEdition(ctx, state);
    let fips: ReadonlyMap<string, UnitFips> | null = null;
    if (edition !== undefined) {
      try {
        fips = await listingFips(ctx, run, edition);
      } catch (error) {
        if (!(error instanceof DatasetFileMissingError)) {
          throw error;
        }
        run.listings.delete(edition);
      }
    }
    if (fips === null) {
      checks.push({ name: 'wikidata', passed: false, detail: 'listing_missing' });
    } else {
      try {
        const holders = await wikidataLocalHolders(ctx, stateByCode(state).fips);
        const placed = placeWikidataHolders(holders, officesByJurisdiction, fips);
        for (const [jurisdiction, list] of placed.placed) {
          wikidataByJurisdiction.set(jurisdiction, list);
        }
        add(placed.counts);
        datasets['wikidata'] = {
          edition: ctx.today,
          downloaded_on: ctx.today,
          source_url: WIKIDATA_SOURCE_URL,
        };
        checks.push({
          name: 'wikidata',
          passed: true,
          detail: `holders=${String(holders.length)} no_office=${String(placed.counts.wikidata_no_office)} ambiguous=${String(placed.counts.wikidata_ambiguous)}`,
        });
      } catch (error) {
        if (!(error instanceof WikidataQueryError)) {
          throw error;
        }
        ctx.log.warn('local.wikidata_failed', { state, reason: error.reason });
        checks.push({ name: 'wikidata', passed: false, detail: error.reason });
      }
    }
  }

  // Holders per jurisdiction: each client's (with its Wikidata holders), then Wikidata's alone.
  const outputs: LocalHoldersOutput[] = [];
  const facts: Fact[] = [];
  const memberTypes = new Set<string>();
  const usedWikidata = new Set<string>();
  for (const entry of clients) {
    const st = stored.get(entry.client);
    const offices = officesByJurisdiction.get(entry.jurisdiction) ?? [];
    const wikidata = usedWikidata.has(entry.jurisdiction)
      ? []
      : (wikidataByJurisdiction.get(entry.jurisdiction) ?? []);
    usedWikidata.add(entry.jurisdiction);
    const main = st?.main_body_id ?? null;
    const checkedAt = st?.processed_at ?? null;
    const readNames = read.get(entry.client)?.persons ?? new Map<string, LegistarPerson>();
    const persons = new Map<string, LocalPersonNames>();
    for (const person of previousPeople) {
      const prefix = `legistar:${entry.client}:`;
      if (person.source_key.startsWith(prefix)) {
        persons.set(person.source_key.slice(prefix.length), {
          firstName: person.first_name ?? null,
          lastName: person.last_name ?? null,
          fullName: person.name,
        });
      }
    }
    for (const person of readNames.values()) {
      persons.set(person.id, {
        firstName: person.firstName,
        lastName: person.lastName,
        fullName: person.fullName,
      });
    }
    const built = localHolders({
      client: st === undefined || main === null || checkedAt === null ? null : entry.client,
      records: st?.records ?? [],
      persons,
      offices,
      wikidata,
      today: ctx.today,
      checkedAt: checkedAt ?? wikidataAt,
      wikidataCheckedAt: wikidataAt,
      requestUrls: {
        officeRecords:
          main === null ? null : legistarUrl(entry.client, `Bodies/${main}/OfficeRecords`, {}),
      },
    });
    outputs.push(built);
    for (const type of built.memberTypes) {
      memberTypes.add(type);
    }
    if (st !== undefined) {
      appendAll(
        facts,
        meetingFacts({
          client: entry.client,
          state: st,
          offices,
          officeholders: built.officeholders,
          today: ctx.today,
        }),
      );
    }
  }
  for (const [jurisdiction, wikidata] of wikidataByJurisdiction) {
    if (usedWikidata.has(jurisdiction)) {
      continue;
    }
    outputs.push(
      localHolders({
        client: null,
        records: [],
        persons: new Map(),
        offices: officesByJurisdiction.get(jurisdiction) ?? [],
        wikidata,
        today: ctx.today,
        checkedAt: wikidataAt,
        requestUrls: { officeRecords: null },
      }),
    );
  }

  const people = new Map<string, BPerson>();
  const aliases = new Map<string, BPersonAlias>();
  const officeholders = new Map<string, BOfficeholder>();
  const vacancies: VacancyRow[] = [];
  const conflicts: ConflictRow[] = [];
  const review: LocalConflictReview[] = [];
  const photoRequests = new Map<string, LocalPhotoRequest>();
  for (const built of outputs) {
    add(built.counts);
    for (const person of built.people) {
      if (!people.has(person.source_key)) people.set(person.source_key, person);
    }
    for (const alias of built.aliases) aliases.set(alias.source_key, alias);
    for (const row of built.officeholders) {
      if (!officeholders.has(row.source_key)) officeholders.set(row.source_key, row);
    }
    appendAll(vacancies, built.vacancies);
    appendAll(conflicts, built.conflicts);
    appendAll(review, built.review);
    for (const request of built.photos) {
      if (!photoRequests.has(request.personKey)) photoRequests.set(request.personKey, request);
    }
  }
  counts['meeting_times'] = facts.length;

  // Photos (D-942): only for people found through Wikidata or matched to their item.
  const previousPhotos = new Map<string, PhotoRecord>();
  for (const person of previousPeople) {
    if (person.photo !== null) {
      previousPhotos.set(person.source_key, person.photo);
    }
  }
  const outcomes = await localPhotos(ctx, [...photoRequests.values()], previousPhotos);
  const photoOf = new Map(outcomes.map((outcome) => [outcome.personKey, outcome.photo]));
  counts['photos'] = outcomes.filter((outcome) => outcome.photo !== null).length;
  const peopleRows = [...people.values()]
    .sort((a, b) => byteOrder(a.source_key, b.source_key))
    .map((person) =>
      BPersonSchema.parse({ ...person, photo: photoOf.get(person.source_key) ?? null }),
    );
  const assets = await localAssetRows(ctx, peopleRows);
  facts.sort((a, b) => byteOrder(a.key, b.key));

  // The disagreements: a row ConflictRowSchema refuses is counted and dropped; the conflict stays
  // in the officeholder's field_meta.person.conflict.
  const accepted = conflicts.filter((row) => ConflictRowSchema.safeParse(row).success);
  counts['holder_conflict_refused'] = conflicts.length - accepted.length;
  if (!opts.dryRun) {
    await writeConflicts(ctx, 's09-local', state, accepted);
    if (review.length > 0) {
      await ctx.bucket.putJson(localConflictsReportKey(ctx.today, state), review, ReviewSchema);
    }
  }
  counts['requests_legistar'] = run.budget.used() - usedBefore;
  if (counts['clients_read'] !== 0) {
    datasets['legistar'] = {
      edition: ctx.today,
      downloaded_on: ctx.today,
      source_url: LEGISTAR_SOURCE_URL,
    };
  }
  for (const name of LOCAL_COUNTS) {
    run.totals[name] = (run.totals[name] ?? 0) + (counts[name] ?? 0);
  }
  ctx.log.info('local.state', { state, ...counts, stopped: run.stop ?? 'no' });

  const files = [
    await opts.out.writeRows(S09_LOCAL_FILES.people, peopleRows),
    await opts.out.writeRows(
      S09_LOCAL_FILES.personAliases,
      [...aliases.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    ),
    await opts.out.writeRows(
      S09_LOCAL_FILES.officeholders,
      [...officeholders.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    ),
    await opts.out.writeRows(S09_LOCAL_FILES.facts, facts),
    await opts.out.writeRows(S09_LOCAL_FILES.vacancies, vacancies),
    await opts.out.writeRows(S09_LOCAL_FILES.assets, assets),
  ];
  const detail = (names: readonly string[]) =>
    names.map((name) => `${name}=${String(counts[name] ?? 0)}`).join(' ');
  return {
    files,
    checks: [
      {
        name: 'local',
        passed: true,
        detail: `${detail(LOCAL_COUNTS)} ${detail([
          'past_holders',
          'non_member',
          'clients_failed',
          'main_body_unknown',
          'wikidata_no_office',
          'wikidata_ambiguous',
          'holder_conflict_refused',
        ])} stopped=${run.stop ?? 'no'}`,
      },
      ...checks,
      { name: 'photos', passed: true, detail: localPhotosDetail(outcomes) },
      {
        name: 'member_types',
        passed: true,
        detail: [...memberTypes].sort(byteOrder).join('; ').slice(0, 2000),
      },
    ],
    datasets,
  };
}

/** The oldest day a client of the state was read; '' when one never was, null with no client. */
function oldestRead(
  clients: readonly LegistarDiscoveryClient[],
  states: ReadonlyMap<string, LegistarClientState>,
): string | null {
  let oldest: string | null = null;
  for (const entry of clients) {
    const day = states.get(entry.client)?.processed_on ?? '';
    if (oldest === null || day < oldest) {
      oldest = day;
    }
  }
  return oldest;
}

/** Stage 9b with its client list and budget given. */
export function makeS09Local(deps: S09LocalDeps): StageModule {
  return {
    id: 's09-local',
    milestone: 3,
    blockingChecks: [],
    /**
     * The states stage 4 wrote; those with Legistar clients first, the state whose client was read
     * longest ago first, so a state the budget left unread one day is read first the next.
     */
    async states(ctx) {
      const found = (await listStageStates(ctx, 's04-expand')).filter((code) => code !== 'US');
      const discovery = await deps.loadDiscovery();
      const oldest = new Map<string, string | null>();
      for (const state of found) {
        const clients = discovery.clients.filter(
          (entry) => entry.answer === 'ok' && entry.state === state,
        );
        const states = new Map<string, LegistarClientState>();
        for (const entry of clients) {
          states.set(entry.client, await readClientState(ctx, entry.client));
        }
        oldest.set(state, oldestRead(clients, states));
      }
      return [...found].sort((a, b) => {
        const left = oldest.get(a) ?? null;
        const right = oldest.get(b) ?? null;
        if (left !== right) {
          if (left === null) return 1;
          if (right === null) return -1;
          return left < right ? -1 : 1;
        }
        return a < b ? -1 : a > b ? 1 : 0;
      });
    },
    run(ctx, state, opts) {
      return runState(ctx, deps, state, opts);
    },
  };
}

/** Stage 9b over data/legistar-discovery.yaml with the 700-request budget. */
export const s09Local: StageModule = makeS09Local({
  loadDiscovery: () => loadLegistarDiscovery(),
  budget: LOCAL_REQUEST_BUDGET,
});

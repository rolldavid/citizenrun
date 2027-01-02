// Fetching one local client (PIPE-records-legistar steps 2 and 5): its main body, a head pass over
// the events changed since its head mark (over the last six weeks while it has none), a newest-first backfill a month at a time back to the body's window, and
// the selected matters' texts, each through the source's reader and inside one request budget per
// host. Every local body's window starts on 2018-01-01 unless its body or client names another day
// (D-1024 ruling 1). The snapshot is what the source published, kept whole between runs, so a recovered client
// needs no new backfill. Nothing here names a member in a log line.
import type { Readable } from 'node:stream';
import { storeText } from '../crawlers/text-store.ts';
import { appendAll } from '../lib/arrays.ts';
import type { LegistarClientsFile, RecordsBodyEntry } from '../lib/data-files.ts';
import type {
  FetchRequest,
  FetchResult,
  Fetcher,
  StreamMeta,
  StreamResult,
} from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  CHICAGO_ELMS_FIRST_DAY,
  ChicagoElmsRequestError,
  chicagoElmsVoteRows,
} from '../sources/chicago-elms.ts';
import {
  MONTGOMERY_MD_FIRST_DAY,
  MontgomeryMdRequestError,
  montgomeryMdVoteRows,
} from '../sources/montgomery-md-votes.ts';
import {
  CIVICCLERK_TENANTS,
  CivicclerkRequestError,
  civicclerkEvents,
  civicclerkMeeting,
} from '../sources/civicclerk.ts';
import type { CivicclerkEvent } from '../sources/civicclerk.ts';
import { digitsId } from '../sources/legistar-model.ts';
import type {
  LegistarBody,
  LegistarEvent,
  LocalItem,
  LocalMatterText,
  LocalSource,
  LocalVoteRow,
} from '../sources/legistar-model.ts';
import {
  LegistarError,
  LegistarRequestError,
  LocalSourceError,
  legistarBodies,
  legistarEventItems,
  legistarEvents,
  legistarItemVotes,
  legistarMatterText,
  legistarOfficeRecords,
} from '../sources/legistar.ts';
import {
  SOCRATA_SETS,
  SocrataRequestError,
  socrataFirstDay,
  socrataVoteRows,
} from '../sources/socrata-votes.ts';
import type { SocrataVoteSet } from '../sources/socrata-votes.ts';
import { LOCAL_HEAD_DAYS, LOCAL_NO_EVENTS_DAYS, MAIN_BODY_PATTERN } from './local-constants.ts';
import { HEAD_MARKS_MAX } from './local-state.ts';
import type { LegistarClientsState } from './local-state.ts';
import { cleanText, codePoints, cutChars } from './openstates-build.ts';
import {
  DigitsSchema,
  LocalSourceItemRowSchema,
  LocalSourceMatterRowSchema,
  LocalSourceVoteRowSchema,
} from './rows.ts';
import type {
  LocalBodyStatusRow,
  LocalSourceItemRow,
  LocalSourceMatterRow,
  LocalSourceVoteRow,
} from './rows.ts';
import { SafeUrlSchema } from '@citizenrun/shared';

/**
 * A registered local client. Its `from` may be absent, and an absent `from` reads as
 * `LOCAL_RECORDS_FROM`.
 */
export type LegistarClientEntry = Omit<LegistarClientsFile[number], 'from'> & {
  readonly from?: string | undefined;
};

/** The first day of a local body's window when neither the body nor the client names one (H1). */
export const LOCAL_RECORDS_FROM = '2018-01-01';

/** A local body's window start: the body's `window_from`, else the client's `from`, else 2018-01-01. */
export function localWindowFrom(
  body: Pick<RecordsBodyEntry, 'window_from'>,
  client: Pick<LegistarClientEntry, 'from'>,
): string {
  return body.window_from ?? client.from ?? LOCAL_RECORDS_FROM;
}

// --- the request budget ---

/** A request to a host whose budget is spent; thrown before the request is sent. */
export class BudgetExhausted extends Error {
  override readonly name = 'BudgetExhausted';
  readonly host: string;

  constructor(host: string) {
    super(`the run's request budget for ${host} is spent`);
    this.host = host;
  }
}

export type HostBudget = { remaining(host: string): number };

function hostOf(url: string): string {
  return new URL(url).host.toLowerCase();
}

/**
 * `ctx` with its fetcher wrapped: every request (fetch, download or stream) counts against its
 * host's budget of `perHost`, and a request to a host at zero throws `BudgetExhausted` before it
 * is sent. The wrapper is the run's only request counter; the readers know nothing of it.
 */
export function withRequestBudget(
  ctx: RunContext,
  perHost: number,
): { ctx: RunContext; budget: HostBudget } {
  const used = new Map<string, number>();
  const take = (url: string): void => {
    const host = hostOf(url);
    const count = used.get(host) ?? 0;
    if (count >= perHost) {
      throw new BudgetExhausted(host);
    }
    used.set(host, count + 1);
  };
  const inner = ctx.fetcher;
  const fetcher: Fetcher = {
    async fetch(req: FetchRequest): Promise<FetchResult> {
      take(req.url);
      return inner.fetch(req);
    },
    async download(req: FetchRequest, key: string): Promise<FetchResult> {
      take(req.url);
      return inner.download(req, key);
    },
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      take(req.url);
      return inner.stream(req, consume);
    },
  };
  return {
    ctx: { ...ctx, fetcher },
    budget: { remaining: (host) => Math.max(0, perHost - (used.get(host.toLowerCase()) ?? 0)) },
  };
}

// --- the client's input and run ---

export type ClientSnapshot = {
  readonly items: readonly LocalSourceItemRow[];
  readonly votes: readonly LocalSourceVoteRow[];
  readonly matters: readonly LocalSourceMatterRow[];
};

export type ClientState = LegistarClientsState['clients'][string];

export type ClientInput = {
  readonly client: LegistarClientEntry;
  readonly body: RecordsBodyEntry;
  readonly previous: ClientSnapshot;
  readonly state: ClientState | null;
};

export type OfficeRecord = {
  readonly personName: string;
  readonly start: string | null;
  readonly end: string | null;
};

export type ClientRun = {
  readonly snapshot: ClientSnapshot;
  readonly state: ClientState;
  readonly status: 'ok' | 'failed';
  readonly reason: LocalBodyStatusRow['reason'];
  readonly headCompleted: boolean;
  readonly officeRecords: readonly OfficeRecord[];
  readonly counts: Readonly<Record<string, number>>;
  /**
   * The texts a CivicClerk or Socrata item read published with its items (one description per
   * item), kept for `fetchSelectedTexts`, which records the selected ones with no extra request.
   */
  readonly itemTexts: readonly LocalMatterText[];
};

export const EMPTY_SNAPSHOT: ClientSnapshot = Object.freeze({ items: [], votes: [], matters: [] });

function emptyState(): ClientState {
  return {
    main_body_id: null,
    had_events: false,
    last_event_on: null,
    processed_on: null,
    backfill_before: null,
    backfill_done: false,
    head_marks: [],
    head_modified_after: null,
  };
}

// --- dates and values ---

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

function addDays(date: string, days: number): string {
  return new Date((dayNumber(date) + days) * 86_400_000).toISOString().slice(0, 10);
}

/** The same day one calendar month earlier, clamped to the last day of that month. */
export function monthBefore(date: string): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  const year = m === 1 ? y - 1 : y;
  const month = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(d, last);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function maxDate(a: string, b: string): string {
  return a > b ? a : b;
}

function laterDate(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return maxDate(a, b);
}

const INSTANT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?$/;

/** An ISO instant as `YYYY-MM-DDTHH:MM:SS.sssZ`; a zone-less instant is UTC; null when not one. */
export function normalInstant(value: string | null): string | null {
  const match = INSTANT.exec(value ?? '');
  if (match === null) return null;
  const [, date = '', hm = '', ss = '00', frac = '', zone = 'Z'] = match;
  if (zone === 'Z') {
    return `${date}T${hm}:${ss}.${frac.padEnd(3, '0').slice(0, 3)}Z`;
  }
  const ms = Date.parse(`${date}T${hm}:${ss}.${frac.padEnd(3, '0').slice(0, 3)}${zone}`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** Control characters to spaces, trimmed, NFC, cut to `max` code points; null when blank. */
function field(value: string | null, max: number): string | null {
  if (value === null) return null;
  const clean = cutChars(cleanText(value), max).trim();
  return clean === '' ? null : clean;
}

function safeUrl(value: string | null): string | null {
  return value !== null && SafeUrlSchema.safeParse(value).success ? value : null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

// --- the snapshot rows ---

function itemRow(
  client: string,
  source: LocalSource,
  item: LocalItem,
  fetchedAt: string,
): LocalSourceItemRow | null {
  if (
    !DigitsSchema.safeParse(item.itemId).success ||
    !DigitsSchema.safeParse(item.eventId).success
  ) {
    return null;
  }
  return LocalSourceItemRowSchema.parse({
    client,
    source,
    item_id: item.itemId,
    event_id: item.eventId,
    event_date: item.eventDate,
    body_id: field(item.bodyId, 40),
    action_name: field(item.actionName, 500),
    passed: item.passed,
    result_text: field(item.resultText, 200),
    matter_id:
      item.matterId !== null && DigitsSchema.safeParse(item.matterId).success
        ? item.matterId
        : null,
    matter_file: field(item.matterFile, 200),
    matter_title: field(item.matterTitle, 10_000),
    matter_version: field(item.matterVersion, 40),
    agenda_number: field(item.agendaNumber, 80),
    event_url: safeUrl(item.eventUrl),
    last_modified: normalInstant(item.lastModified),
    fetched_at: fetchedAt,
  });
}

function voteRow(client: string, vote: LocalVoteRow): LocalSourceVoteRow | null {
  const personName = field(vote.personName, 200);
  if (personName === null || !DigitsSchema.safeParse(vote.itemId).success) {
    return null;
  }
  return LocalSourceVoteRowSchema.parse({
    client,
    item_id: vote.itemId,
    person_id: field(vote.personId, 40),
    person_name: personName,
    value: field(vote.value, 80) ?? '',
  });
}

function sortItems(items: LocalSourceItemRow[]): LocalSourceItemRow[] {
  return items.sort(
    (a, b) => byteOrder(a.event_date, b.event_date) || Number(a.item_id) - Number(b.item_id),
  );
}

function sortVotes(votes: LocalSourceVoteRow[]): LocalSourceVoteRow[] {
  return votes.sort(
    (a, b) =>
      Number(a.item_id) - Number(b.item_id) ||
      byteOrder(a.person_name, b.person_name) ||
      byteOrder(a.person_id ?? '', b.person_id ?? ''),
  );
}

function sortMatters(matters: LocalSourceMatterRow[]): LocalSourceMatterRow[] {
  return matters.sort(
    (a, b) =>
      Number(a.matter_id) - Number(b.matter_id) || byteOrder(a.version ?? '', b.version ?? ''),
  );
}

type EventContent = {
  readonly items: readonly LocalItem[];
  readonly votes: readonly LocalVoteRow[];
  readonly texts: readonly LocalMatterText[];
};

/**
 * The snapshot with one event's items and votes replaced by a fresh read: a stored item of the
 * event the reply no longer lists is removed, and every vote of the event's items is replaced.
 */
function replaceEvent(
  snapshot: ClientSnapshot,
  client: string,
  source: LocalSource,
  eventId: string,
  content: EventContent,
  fetchedAt: string,
): ClientSnapshot {
  const fresh = content.items.flatMap((item) => itemRow(client, source, item, fetchedAt) ?? []);
  const gone = new Set(
    snapshot.items.filter((item) => item.event_id === eventId).map((item) => item.item_id),
  );
  const freshIds = new Set(fresh.map((item) => item.item_id));
  const touched = new Set([...gone, ...freshIds]);
  const items = snapshot.items.filter(
    (item) => item.event_id !== eventId && !freshIds.has(item.item_id),
  );
  const votes = snapshot.votes.filter((vote) => !touched.has(vote.item_id));
  for (const vote of content.votes) {
    if (!freshIds.has(vote.itemId)) continue;
    const row = voteRow(client, vote);
    if (row !== null) votes.push(row);
  }
  return {
    items: sortItems([...items, ...fresh]),
    votes: sortVotes(votes),
    matters: snapshot.matters,
  };
}

// --- the main body ---

/**
 * The name of a client's main body (DATA-records-legistar-clients): `MAIN_BODY_PATTERN`'s council,
 * commission, board or legislature, and from D-945 a school, transit, utility, water, hospital,
 * port or fire district's governing board: a board of education, a school board, a board of
 * directors or a board of trustees.
 */
export const LOCAL_MAIN_BODY_PATTERN = new RegExp(
  `${MAIN_BODY_PATTERN.source}|\\b(board of (education|directors|trustees)|school board)\\b`,
  MAIN_BODY_PATTERN.flags,
);

// --- the readers ---

/** One meeting of the main body; `read` is null when the meeting has nothing to read yet. */
type EventRef = {
  readonly id: string;
  readonly date: string;
  readonly lastModified: string | null;
  readonly read: (() => Promise<EventContent>) | null;
};

type Reader = {
  readonly source: LocalSource;
  /** The first day the source publishes, when it starts after a window may (null: not known). */
  readonly firstDay: string | null;
  /** The main body id (null for a single-body source); undefined when none can be chosen. */
  mainBody(ctx: RunContext, state: ClientState, today: string): Promise<string | null | undefined>;
  /** The main body's meetings dated in `[from, before)`. */
  events(
    ctx: RunContext,
    main: string | null,
    from: string,
    before: string | null,
  ): Promise<EventRef[]>;
  /**
   * The main body's meetings dated on or after `from` whose last change is at or after `since`;
   * null for a source whose meetings carry no last change (its head pass reads the window).
   */
  readonly changedEvents:
    | ((ctx: RunContext, main: string | null, from: string, since: string) => Promise<EventRef[]>)
    | null;
  /** The main body's office records; [] for a source that has none. */
  officeRecords(ctx: RunContext, main: string | null): Promise<OfficeRecord[]>;
  /** A matter's text at `version`, read from the source; null for a source whose texts come with its items. */
  readonly matterText:
    | ((ctx: RunContext, matterId: string, version: string | null) => Promise<LocalMatterText>)
    | null;
};

/**
 * Among the active bodies whose name matches `LOCAL_MAIN_BODY_PATTERN`, the one with the most of
 * `events`, ties to the lowest id; null when no body matches.
 */
export function chooseMainBody(
  bodies: readonly LegistarBody[],
  events: readonly LegistarEvent[],
): string | null {
  const counts = new Map<string, number>();
  for (const event of events) {
    counts.set(event.bodyId, (counts.get(event.bodyId) ?? 0) + 1);
  }
  let best: { id: string; count: number } | null = null;
  for (const body of bodies) {
    if (!body.active || !LOCAL_MAIN_BODY_PATTERN.test(body.name)) continue;
    const count = counts.get(body.id) ?? 0;
    if (
      best === null ||
      count > best.count ||
      (count === best.count && Number(body.id) < Number(best.id))
    ) {
      best = { id: body.id, count };
    }
  }
  return best?.id ?? null;
}

/** The CivicClerk body name matching `LOCAL_MAIN_BODY_PATTERN` with the most events, ties to the first by name. */
function chooseCivicclerkBody(events: readonly CivicclerkEvent[]): string | null {
  const counts = new Map<string, number>();
  for (const event of events) {
    if (event.bodyName === null || !LOCAL_MAIN_BODY_PATTERN.test(event.bodyName)) continue;
    counts.set(event.bodyName, (counts.get(event.bodyName) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || byteOrder(a[0], b[0]));
  return ranked[0]?.[0] ?? null;
}

/** One Legistar meeting: reading it reads its items and every acted item's votes. */
function legistarEventRef(ctx: RunContext, client: string, event: LegistarEvent): EventRef {
  return {
    id: event.id,
    date: event.date,
    lastModified: event.lastModified,
    read: async () => {
      const items = await legistarEventItems(ctx, client, event);
      const votes: LocalVoteRow[] = [];
      for (const item of items) {
        if (item.actionName === null) continue;
        appendAll(votes, await legistarItemVotes(ctx, client, item.itemId));
      }
      return { items, votes, texts: [] };
    },
  };
}

function legistarReader(client: string): Reader {
  return {
    source: 'legistar',
    firstDay: null,
    async mainBody(ctx, state, today) {
      if (state.main_body_id !== null) return state.main_body_id;
      const bodies = await legistarBodies(ctx, client);
      const events = await legistarEvents(ctx, client, {
        bodyId: null,
        from: addDays(today, -365),
        before: null,
      });
      return chooseMainBody(bodies, events) ?? undefined;
    },
    async events(ctx, main, from, before) {
      if (main === null) return [];
      const events = await legistarEvents(ctx, client, { bodyId: main, from, before });
      return events.map((event) => legistarEventRef(ctx, client, event));
    },
    async changedEvents(ctx, main, from, since) {
      if (main === null) return [];
      const events = await legistarEvents(ctx, client, {
        bodyId: main,
        from,
        before: null,
        modifiedSince: since,
      });
      return events.map((event) => legistarEventRef(ctx, client, event));
    },
    async officeRecords(ctx, main) {
      if (main === null) return [];
      const records = await legistarOfficeRecords(ctx, client, main);
      return records.map((record) => ({
        personName: record.personName,
        start: record.start,
        end: record.end,
      }));
    },
    matterText: (ctx, matterId, version) => legistarMatterText(ctx, client, matterId, version),
  };
}

function civicclerkReader(tenant: string): Reader {
  const ofMain = (events: readonly CivicclerkEvent[], main: string | null) =>
    events.filter(
      (event) =>
        main !== null && event.bodyName !== null && digitsId('civicclerk', event.bodyName) === main,
    );
  return {
    source: 'civicclerk',
    firstDay: null,
    async mainBody(ctx, state, today) {
      if (state.main_body_id !== null) return state.main_body_id;
      const events = await civicclerkEvents(ctx, tenant, {
        from: addDays(today, -365),
        before: null,
      });
      const name = chooseCivicclerkBody(events);
      return name === null ? undefined : digitsId('civicclerk', name);
    },
    async events(ctx, main, from, before) {
      const events = ofMain(await civicclerkEvents(ctx, tenant, { from, before }), main);
      return events.map((event) => {
        const agendaId = event.agendaId;
        return {
          id: agendaId ?? event.id,
          date: event.date,
          lastModified: null,
          read:
            agendaId === null ? null : () => civicclerkMeeting(ctx, tenant, agendaId, event.date),
        };
      });
    },
    changedEvents: null,
    officeRecords: () => Promise.resolve([]),
    matterText: null,
  };
}

function socrataReader(set: SocrataVoteSet): Reader {
  return {
    source: 'socrata',
    firstDay: socrataFirstDay(set),
    mainBody: () => Promise.resolve(null),
    async events(ctx, _main, from, before) {
      const rows = await socrataVoteRows(ctx, set, { from, before });
      const byEvent = new Map<string, LocalItem[]>();
      for (const item of rows.items) {
        const list = byEvent.get(item.eventId) ?? [];
        list.push(item);
        byEvent.set(item.eventId, list);
      }
      return [...byEvent.entries()].map(([id, items]) => {
        const itemIds = new Set(items.map((item) => item.itemId));
        const matterIds = new Set(items.map((item) => item.matterId));
        const content: EventContent = {
          items,
          votes: rows.votes.filter((vote) => itemIds.has(vote.itemId)),
          texts: rows.texts.filter((text) => matterIds.has(text.matterId)),
        };
        return {
          id,
          date: items[0]?.eventDate ?? from,
          lastModified: null,
          read: () => Promise.resolve(content),
        };
      });
    },
    changedEvents: null,
    officeRecords: () => Promise.resolve([]),
    matterText: null,
  };
}

function chicagoElmsReader(): Reader {
  return {
    source: 'chicago-elms',
    firstDay: CHICAGO_ELMS_FIRST_DAY,
    mainBody: () => Promise.resolve(null),
    async events(ctx, _main, from, before) {
      const rows = await chicagoElmsVoteRows(ctx, { from, before });
      const byEvent = new Map<string, LocalItem[]>();
      for (const item of rows.items) {
        const list = byEvent.get(item.eventId) ?? [];
        list.push(item);
        byEvent.set(item.eventId, list);
      }
      return [...byEvent.entries()].map(([id, items]) => {
        const itemIds = new Set(items.map((item) => item.itemId));
        const matterIds = new Set(items.map((item) => item.matterId));
        const content: EventContent = {
          items,
          votes: rows.votes.filter((vote) => itemIds.has(vote.itemId)),
          texts: rows.texts.filter((text) => matterIds.has(text.matterId)),
        };
        return {
          id,
          date: items[0]?.eventDate ?? from,
          lastModified: null,
          read: () => Promise.resolve(content),
        };
      });
    },
    changedEvents: null,
    officeRecords: () => Promise.resolve([]),
    matterText: null,
  };
}

function montgomeryMdReader(): Reader {
  return {
    source: 'montgomery-md-votes',
    firstDay: MONTGOMERY_MD_FIRST_DAY,
    mainBody: () => Promise.resolve(null),
    async events(ctx, _main, from, before) {
      const rows = await montgomeryMdVoteRows(ctx, { from, before });
      const byEvent = new Map<string, LocalItem[]>();
      for (const item of rows.items) {
        const list = byEvent.get(item.eventId) ?? [];
        list.push(item);
        byEvent.set(item.eventId, list);
      }
      return [...byEvent.entries()].map(([id, items]) => {
        const itemIds = new Set(items.map((item) => item.itemId));
        const matterIds = new Set(items.map((item) => item.matterId));
        const content: EventContent = {
          items,
          votes: rows.votes.filter((vote) => itemIds.has(vote.itemId)),
          texts: rows.texts.filter((text) => matterIds.has(text.matterId)),
        };
        return {
          id,
          date: items[0]?.eventDate ?? from,
          lastModified: null,
          read: () => Promise.resolve(content),
        };
      });
    },
    changedEvents: null,
    officeRecords: () => Promise.resolve([]),
    matterText: null,
  };
}

/** The body's reader by its `source`, through the source's registry; null when the slug has none. */
function readerOf(c: ClientInput): Reader | null {
  const slug = c.client.client;
  switch (c.body.source) {
    case 'legistar':
      return legistarReader(slug);
    case 'civicclerk': {
      const tenant = Object.hasOwn(CIVICCLERK_TENANTS, slug) ? CIVICCLERK_TENANTS[slug] : undefined;
      return tenant === undefined ? null : civicclerkReader(tenant);
    }
    case 'socrata': {
      const set = Object.hasOwn(SOCRATA_SETS, slug) ? SOCRATA_SETS[slug] : undefined;
      return set === undefined ? null : socrataReader(set);
    }
    case 'chicago-elms':
      return chicagoElmsReader();
    case 'montgomery-md-votes':
      return montgomeryMdReader();
    case 'voteview':
    case 'openstates':
    case 'none':
      return null;
  }
}

// --- failures ---

const REFUSALS: ReadonlySet<string> = new Set([
  'blocked_host',
  'daily_cap',
  'election_night',
  'election_night_pace',
  'not_https',
  'retry_later',
  'needs_browser',
  'local_only',
  'terms_unread',
  'host_cap',
  'challenge',
]);

/** A request the fetcher refused or a host it stopped: the run stops there and marks nothing. */
function isRefusal(error: unknown): boolean {
  return (
    (error instanceof LegistarError || error instanceof LocalSourceError) &&
    REFUSALS.has(error.reason)
  );
}

/** The body's failure reason for a reader's error (step 5); null for an error of our own. */
function failureReason(error: unknown): LocalBodyStatusRow['reason'] {
  if (error instanceof LegistarError) {
    switch (error.answer.kind) {
      case 'not_client':
        return 'not_a_client';
      case 'token_required':
        return 'token_required';
      case 'events_not_public':
        return 'events_not_public';
      case 'ok':
      case 'error':
        return error.reason === 'paging_ignored' ? 'paging_ignored' : 'adapter_error';
    }
  }
  if (error instanceof LocalSourceError) {
    return error.reason === 'paging_ignored' ? 'paging_ignored' : 'adapter_error';
  }
  if (
    error instanceof LegistarRequestError ||
    error instanceof CivicclerkRequestError ||
    error instanceof SocrataRequestError ||
    error instanceof ChicagoElmsRequestError ||
    error instanceof MontgomeryMdRequestError
  ) {
    return 'adapter_error';
  }
  return null;
}

// --- the head pass ---

/** The head window's first day: the body's window start or six weeks before today, the later. */
export function headFrom(c: ClientInput, today: string): string {
  return maxDate(localWindowFrom(c.body, c.client), addDays(today, -LOCAL_HEAD_DAYS));
}

/** How far back the backfill reads: the body's window start, or the source's first day if later. */
function backfillFloor(c: ClientInput, reader: Reader): string {
  const windowFrom = localWindowFrom(c.body, c.client);
  return reader.firstDay === null ? windowFrom : maxDate(windowFrom, reader.firstDay);
}

function stopped(
  c: ClientInput,
  state: ClientState,
  counts: Record<string, number>,
  failure: LocalBodyStatusRow['reason'],
): ClientRun {
  return {
    snapshot: c.previous,
    state,
    status: failure === null ? 'ok' : 'failed',
    reason: failure,
    headCompleted: false,
    officeRecords: [],
    counts,
    itemTexts: [],
  };
}

/** The later of two normalised instants (null when both are). */
function laterInstant(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}

/**
 * The head marks after a pass by change: the previous marks with each changed meeting's last change
 * written over its own, the newest `HEAD_MARKS_MAX` kept (by last change, then id).
 */
function mergedMarks(
  previous: ClientState['head_marks'],
  changed: readonly EventRef[],
): ClientState['head_marks'] {
  const marks = new Map(previous.map((mark) => [mark.event_id, mark.last_modified]));
  for (const event of changed) {
    if (event.read === null || !DigitsSchema.safeParse(event.id).success) continue;
    marks.set(event.id, normalInstant(event.lastModified));
  }
  return [...marks.entries()]
    .map(([event_id, last_modified]) => ({ event_id, last_modified }))
    .sort(
      (a, b) =>
        byteOrder(a.last_modified ?? '', b.last_modified ?? '') ||
        Number(a.event_id) - Number(b.event_id),
    )
    .slice(-HEAD_MARKS_MAX);
}

/**
 * The head pass (12b steps 2 and 6). A client with a head mark (`head_modified_after`) and a last
 * meeting on record, read through a source whose meetings carry their last change, reads only the
 * main body's meetings of its window changed since that mark (D-945: Legistar's
 * `EventLastModifiedUtc` filter), and fails `no_recent_events` when it had meetings and its last
 * one is more than 60 days old (PC12B-52). Any other client reads the main body's meetings from the
 * head window's first day; with none, those of the last 60 days, and with still none for a body
 * that had them, the client fails `no_recent_events`. Either way each meeting that is new or whose
 * last change differs from its mark is read again (its items, and every acted item's votes); one
 * with an equal last change is not. A completed pass moves the head mark to the greatest last change
 * it saw and, for Legistar, reads the main body's office records once. A reader's error fails the
 * client with its reason and keeps the snapshot as it was; the budget or a refusal stops the pass
 * with nothing changed, its mark included (`headCompleted` false).
 */
export async function runClientHead(ctx: RunContext, c: ClientInput): Promise<ClientRun> {
  const counts: Record<string, number> = {};
  const previousState = c.state ?? emptyState();
  const reader = readerOf(c);
  if (reader === null) {
    bump(counts, 'reader_missing');
    return stopped(c, previousState, counts, 'adapter_error');
  }
  const slug = c.client.client;
  const fetchedAt = ctx.now.toISOString();
  let main: string | null = previousState.main_body_id;
  try {
    const chosen = await reader.mainBody(ctx, previousState, ctx.today);
    if (chosen === undefined) {
      return stopped(c, previousState, counts, 'main_body_unknown');
    }
    main = chosen;
    const mark = previousState.head_modified_after ?? null;
    const byChange =
      mark !== null && previousState.last_event_on !== null && reader.changedEvents !== null;
    let events: EventRef[];
    let seen: string[];
    if (byChange) {
      events = await reader.changedEvents(ctx, main, localWindowFrom(c.body, c.client), mark);
      seen = events.map((event) => event.date);
      bump(counts, 'head_by_change');
      const last = seen.reduce<string | null>(laterDate, previousState.last_event_on);
      if (
        previousState.had_events &&
        last !== null &&
        last < addDays(ctx.today, -LOCAL_NO_EVENTS_DAYS)
      ) {
        return stopped(c, { ...previousState, main_body_id: main }, counts, 'no_recent_events');
      }
    } else {
      events = await reader.events(ctx, main, headFrom(c, ctx.today), null);
      seen = events.map((event) => event.date);
      if (events.length === 0) {
        const wider = await reader.events(
          ctx,
          main,
          addDays(ctx.today, -LOCAL_NO_EVENTS_DAYS),
          null,
        );
        if (wider.length === 0 && previousState.had_events) {
          return stopped(c, { ...previousState, main_body_id: main }, counts, 'no_recent_events');
        }
        seen = wider.map((event) => event.date);
      }
    }
    const marks = new Map(
      previousState.head_marks.map((entry) => [entry.event_id, entry.last_modified]),
    );
    let snapshot = c.previous;
    const itemTexts: LocalMatterText[] = [];
    const ordered = [...events].sort(
      (a, b) => byteOrder(a.date, b.date) || Number(a.id) - Number(b.id),
    );
    let headMark = mark;
    for (const event of ordered) {
      if (event.read === null) continue;
      const lastModified = normalInstant(event.lastModified);
      headMark = laterInstant(headMark, lastModified);
      if (lastModified !== null && marks.has(event.id) && marks.get(event.id) === lastModified) {
        bump(counts, 'events_unchanged');
        continue;
      }
      const content = await event.read();
      snapshot = replaceEvent(snapshot, slug, reader.source, event.id, content, fetchedAt);
      appendAll(itemTexts, content.texts);
      bump(counts, 'events_read');
      bump(counts, 'items_read', content.items.length);
      bump(counts, 'votes_read', content.votes.length);
    }
    const officeRecords = await reader.officeRecords(ctx, main);
    const headMarks = byChange
      ? mergedMarks(previousState.head_marks, ordered)
      : ordered
          .filter((event) => event.read !== null && DigitsSchema.safeParse(event.id).success)
          .map((event) => ({
            event_id: event.id,
            last_modified: normalInstant(event.lastModified),
          }))
          .reverse()
          .slice(0, HEAD_MARKS_MAX)
          .reverse();
    const state: ClientState = {
      ...previousState,
      main_body_id: main,
      had_events: previousState.had_events || seen.length > 0,
      last_event_on: seen.reduce<string | null>(laterDate, previousState.last_event_on),
      processed_on: ctx.today,
      head_marks: headMarks,
      head_modified_after: headMark,
    };
    return {
      snapshot,
      state,
      status: 'ok',
      reason: null,
      headCompleted: true,
      officeRecords,
      counts,
      itemTexts,
    };
  } catch (error) {
    const state = { ...previousState, main_body_id: main };
    if (error instanceof BudgetExhausted) {
      bump(counts, 'budget_exhausted');
      return stopped(c, state, counts, null);
    }
    if (isRefusal(error)) {
      bump(counts, 'host_refused');
      return stopped(c, state, counts, null);
    }
    const reason = failureReason(error);
    if (reason === null) {
      throw error;
    }
    return stopped(c, state, counts, reason);
  }
}

// --- the backfill ---

/**
 * The backfill: for a client whose head pass completed and whose backfill is not
 * done, the main body's meetings one calendar month at a time, newest first, from `backfill_before`
 * (at first the head window's first day) back to the body's window start, or to the source's
 * first day where the source starts later. `backfill_before` moves only when a whole month was
 * read, and the backfill is done when it reaches that floor. A done backfill whose floor has since
 * moved earlier (a window moved back) opens again from where it stopped, newest month first
 * (`backfill_reopened`). An error, a refusal or the budget stops the backfill for the run
 * (`backfill_stopped`) and never fails the client; a month cut short leaves no row of it.
 */
export async function runClientBackfill(
  ctx: RunContext,
  c: ClientInput,
  prior: ClientRun,
): Promise<ClientRun> {
  const reader = readerOf(c);
  if (reader === null || !prior.headCompleted || prior.status !== 'ok') {
    return prior;
  }
  const floor = backfillFloor(c, reader);
  const stoppedAt = prior.state.backfill_before;
  const reopened = prior.state.backfill_done && stoppedAt !== null && stoppedAt > floor;
  if (prior.state.backfill_done && !reopened) {
    return prior;
  }
  const slug = c.client.client;
  const fetchedAt = ctx.now.toISOString();
  const counts: Record<string, number> = { ...prior.counts };
  if (reopened) bump(counts, 'backfill_reopened');
  let before = stoppedAt ?? headFrom(c, ctx.today);
  let snapshot = prior.snapshot;
  let state: ClientState = { ...prior.state, backfill_before: before, backfill_done: false };
  const itemTexts: LocalMatterText[] = [...prior.itemTexts];
  try {
    while (before > floor) {
      const monthStart = maxDate(floor, monthBefore(before));
      const events = await reader.events(ctx, state.main_body_id, monthStart, before);
      let month = snapshot;
      const monthTexts: LocalMatterText[] = [];
      for (const event of events) {
        if (event.read === null) continue;
        const content = await event.read();
        month = replaceEvent(month, slug, reader.source, event.id, content, fetchedAt);
        appendAll(monthTexts, content.texts);
        bump(counts, 'items_read', content.items.length);
        bump(counts, 'votes_read', content.votes.length);
      }
      snapshot = month;
      appendAll(itemTexts, monthTexts);
      before = monthStart;
      state = {
        ...state,
        backfill_before: before,
        had_events: state.had_events || events.length > 0,
        last_event_on: events.map((event) => event.date).reduce(laterDate, state.last_event_on),
      };
      bump(counts, 'backfill_months');
    }
    state = { ...state, backfill_done: true };
  } catch (error) {
    if (error instanceof BudgetExhausted) {
      bump(counts, 'budget_exhausted');
    } else if (!isRefusal(error) && failureReason(error) === null) {
      throw error;
    }
    bump(counts, 'backfill_stopped');
  }
  return { ...prior, snapshot, state, counts, itemTexts };
}

// --- the selected matters' texts ---

/**
 * The texts of the selected matters (PIPE-version-match rule 5, "Local (16)"): for each matter and
 * version with no `source_matters` row, Legistar's text at that version (one versions request and
 * one text request); a CivicClerk or Socrata text comes from the item reads with no request. The
 * text (CRLF as LF, NFC) goes to the text cache and its hash and length to a `source_matters` row;
 * a matter with no text is recorded with null hash and length, so it is not requested again until
 * its version changes. The budget or a refusal stops the texts for the run; another error skips
 * the matter (`text_error`).
 */
export async function fetchSelectedTexts(
  ctx: RunContext,
  c: ClientInput,
  run: ClientRun,
  matters: readonly { matterId: string; version: string | null }[],
): Promise<ClientRun> {
  const reader = readerOf(c);
  if (reader === null) return run;
  const slug = c.client.client;
  const fetchedAt = ctx.now.toISOString();
  const counts: Record<string, number> = { ...run.counts };
  const key = (matterId: string, version: string | null) => `${matterId}\u0000${version ?? ''}`;
  const known = new Set(run.snapshot.matters.map((row) => key(row.matter_id, row.version)));
  const added: LocalSourceMatterRow[] = [];
  const record = async (
    matterId: string,
    version: string | null,
    text: string | null,
    sourceUrl: string,
  ): Promise<void> => {
    const url = safeUrl(sourceUrl);
    if (url === null) {
      bump(counts, 'text_url_unsafe');
      return;
    }
    const full = text === null ? '' : text.replace(/\r\n?/g, '\n').normalize('NFC');
    const sha = full.trim() === '' ? null : await storeText(ctx.bucket, full);
    added.push(
      LocalSourceMatterRowSchema.parse({
        client: slug,
        matter_id: matterId,
        version,
        full_text_sha256: sha,
        full_text_chars: sha === null ? null : codePoints(full),
        source_url: url,
        fetched_at: fetchedAt,
      }),
    );
    known.add(key(matterId, version));
    bump(counts, sha === null ? 'texts_null' : 'texts_fetched');
  };
  for (const wanted of matters) {
    const version = field(wanted.version, 40);
    if (
      !DigitsSchema.safeParse(wanted.matterId).success ||
      known.has(key(wanted.matterId, version))
    ) {
      continue;
    }
    if (reader.matterText === null) {
      const found = run.itemTexts.find(
        (text) => text.matterId === wanted.matterId && (text.version ?? null) === version,
      );
      if (found === undefined) {
        bump(counts, 'text_unavailable');
        continue;
      }
      await record(wanted.matterId, version, found.text, found.sourceUrl);
      continue;
    }
    try {
      const text = await reader.matterText(ctx, wanted.matterId, version);
      await record(wanted.matterId, version, text.text, text.sourceUrl);
    } catch (error) {
      if (error instanceof BudgetExhausted) {
        bump(counts, 'budget_exhausted');
        break;
      }
      if (isRefusal(error)) {
        bump(counts, 'host_refused');
        break;
      }
      if (failureReason(error) === null) {
        throw error;
      }
      bump(counts, 'text_error');
    }
  }
  if (added.length === 0) {
    return { ...run, counts };
  }
  return {
    ...run,
    snapshot: { ...run.snapshot, matters: sortMatters([...run.snapshot.matters, ...added]) },
    counts,
  };
}

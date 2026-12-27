// The daily path of PIPE-records-openstates (OI-openstates-key): a state's bills updated since its
// cursor, read from the Open States API, laid out as the rows the dump's tables give, so the
// extraction and every later step of `records-openstates` run on them unchanged. The API's
// `ocd-vote`, `ocd-bill` and `ocd-person` ids are the dump's, so the rows reconcile by key with the
// next monthly dump, whose member options stand. The cursor is written only after the state's
// `_meta.json`.
import { IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  OPENSTATES_DAILY_BUDGET,
  openstatesApiKey,
  readUpdatedBills,
} from '../sources/openstates-api.ts';
import type { ApiBill, UpdatedBillsStop } from '../sources/openstates-api.ts';
import type { DumpTables, TableRead } from '../sources/openstates-dump/source.ts';
import type { DumpRow, DumpTableName } from '../sources/openstates-dump/tables.ts';
import { DUMP_TABLES } from '../sources/openstates-dump/tables.ts';
import { writeRecordsState } from './io.ts';
import { bump } from './openstates-build.ts';
import type { Counts } from './openstates-build.ts';
import type { RecordsMemberVoteRowSchema } from './rows.ts';
import { appendAll } from '../lib/arrays.ts';

type MemberVoteRow = z.infer<typeof RecordsMemberVoteRowSchema>;

/** `pipeline-state/records/api-cursor.json`: each state's last `updated_since`. */
export const API_CURSOR_KEY = `${RECORDS_PREFIXES.state}api-cursor.json`;

/** A state with no cursor yet reads the bills changed in these last days (D-945). */
export const DAILY_FIRST_SINCE_DAYS = 30;

/**
 * A finished read moves the cursor to the run's start less this much, so a change the API had not
 * yet shown when the run began is read by the next run. A bill read twice is merged by key.
 */
export const CURSOR_OVERLAP_MS = 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

export const ApiCursorSchema = z.strictObject({
  states: z.record(
    StateCodeSchema,
    z.strictObject({
      updated_since: IsoInstantSchema,
      finished_at: IsoInstantSchema,
      /** Per-session bookmarks so a multi-session state never rewinds an active session. */
      sessions: z.record(z.string().min(1).max(100), IsoInstantSchema).optional(),
    }),
  ),
});
export type ApiCursor = z.infer<typeof ApiCursorSchema>;

// --- The API's bills as the dump's rows ---

const ARRAY_PLAIN = /^[^\s",{}\\]+$/;

/** A PostgreSQL text array literal, as the dump's COPY text holds one: `{bill,"joint resolution"}`. */
export function pgTextArray(values: readonly string[]): string {
  const elements = values.map((value) =>
    ARRAY_PLAIN.test(value) && value.toUpperCase() !== 'NULL'
      ? value
      : `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`,
  );
  return `{${elements.join(',')}}`;
}

export type ApiTableRows = {
  readonly rows: ReadonlyMap<DumpTableName, readonly DumpRow[]>;
  readonly counts: Counts;
};

/**
 * The rows the dump's tables would hold for `bills`, with the columns DUMP_TABLES reads:
 * the jurisdiction, the sessions (keyed by their identifier, which is what the outputs carry), the
 * chambers, the vote events with their counts, member votes and sources, the voters' person ids,
 * and each bill with its abstracts, versions, sponsorships and sources. A bill read twice keeps its
 * last copy; a vote event read twice keeps its first. The API gives no party or chamber
 * memberships and no bill text, so those tables are empty: a roll call read here has no party
 * tallies until the monthly dump gives them (PC12B-38), and service dates come from the linked
 * roll calls (PC12B-39).
 */
export function apiTableRows(bills: readonly ApiBill[]): ApiTableRows {
  const counts: Counts = {};
  const latest = new Map<string, ApiBill>();
  for (const bill of bills) {
    if (latest.has(bill.id)) {
      bump(counts, 'api_bills_repeated');
      latest.delete(bill.id);
    }
    latest.set(bill.id, bill);
  }

  const jurisdictions = new Map<string, DumpRow>();
  const sessions = new Map<string, DumpRow>();
  const organizations = new Map<string, DumpRow>();
  const voteEvents: DumpRow[] = [];
  const voteCounts: DumpRow[] = [];
  const personVotes: DumpRow[] = [];
  const persons = new Map<string, DumpRow>();
  const voteSources: DumpRow[] = [];
  const billRows: DumpRow[] = [];
  const abstracts: DumpRow[] = [];
  const versions: DumpRow[] = [];
  const sponsorships: DumpRow[] = [];
  const billSources: DumpRow[] = [];
  const billActions: DumpRow[] = [];
  const seenEvents = new Set<string>();

  const organization = (org: ApiBill['from_organization'], jurisdictionId: string): void => {
    if (!organizations.has(org.id)) {
      organizations.set(org.id, {
        id: org.id,
        name: org.name,
        classification: org.classification === '' ? null : org.classification,
        jurisdiction_id: jurisdictionId,
      });
    }
  };

  for (const bill of latest.values()) {
    const jurisdictionId = bill.jurisdiction.id;
    jurisdictions.set(jurisdictionId, { id: jurisdictionId, classification: null });
    sessions.set(`${jurisdictionId}|${bill.session}`, {
      id: bill.session,
      identifier: bill.session,
      start_date: null,
      end_date: null,
      jurisdiction_id: jurisdictionId,
    });
    organization(bill.from_organization, jurisdictionId);
    billRows.push({
      id: bill.id,
      identifier: bill.identifier,
      title: bill.title,
      classification: pgTextArray(bill.classification ?? []),
      subject: pgTextArray(bill.subject ?? []),
      legislative_session_id: bill.session,
      from_organization_id: bill.from_organization.id,
    });
    (bill.abstracts ?? []).forEach((abstract, i) => {
      // The API's abstracts have no id: their place in the bill's list keeps its order.
      abstracts.push({ id: String(i + 1), bill_id: bill.id, abstract: abstract.abstract });
    });
    for (const version of bill.versions ?? []) {
      versions.push({ bill_id: bill.id, note: version.note, date: version.date });
    }
    for (const sponsorship of bill.sponsorships ?? []) {
      sponsorships.push({
        bill_id: bill.id,
        primary: sponsorship.primary ? 't' : 'f',
        classification: sponsorship.classification,
        person_id: sponsorship.person?.id ?? null,
        entity_type: sponsorship.entity_type,
      });
    }
    (bill.sources ?? []).forEach((source, i) => {
      billSources.push({ id: String(i + 1), bill_id: bill.id, url: source.url });
    });
    (bill.actions ?? []).forEach((action, i) => {
      if (action.organization !== null && action.organization !== undefined) {
        organization(action.organization, jurisdictionId);
      }
      billActions.push({
        id: `${bill.id}:action:${String(action.order ?? i)}`,
        bill_id: bill.id,
        organization_id: action.organization?.id ?? bill.from_organization.id,
        description: action.description,
        date: action.date,
        classification: pgTextArray(action.classification ?? []),
        order: String(action.order ?? i),
      });
    });

    for (const event of bill.votes ?? []) {
      if (seenEvents.has(event.id)) {
        bump(counts, 'api_vote_events_repeated');
        continue;
      }
      seenEvents.add(event.id);
      bump(counts, 'api_vote_events');
      organization(event.organization, jurisdictionId);
      voteEvents.push({
        id: event.id,
        motion_text: event.motion_text,
        motion_classification: pgTextArray(event.motion_classification ?? []),
        start_date: event.start_date,
        result: event.result,
        organization_id: event.organization.id,
        legislative_session_id: bill.session,
        bill_id: bill.id,
      });
      for (const count of event.counts ?? []) {
        voteCounts.push({
          vote_event_id: event.id,
          option: count.option,
          value: String(count.value),
        });
      }
      for (const vote of event.votes ?? []) {
        const voterId = vote.voter?.id ?? null;
        if (voterId !== null) persons.set(voterId, { id: voterId });
        personVotes.push({
          vote_event_id: event.id,
          option: vote.option,
          voter_name: vote.voter_name,
          voter_id: voterId,
        });
      }
      (event.sources ?? []).forEach((source, i) => {
        voteSources.push({ id: String(i + 1), vote_event_id: event.id, url: source.url });
      });
    }
  }
  counts['api_bills'] = latest.size;

  const rows = new Map<DumpTableName, readonly DumpRow[]>([
    ['opencivicdata_jurisdiction', [...jurisdictions.values()]],
    ['opencivicdata_legislativesession', [...sessions.values()]],
    ['opencivicdata_organization', [...organizations.values()]],
    ['opencivicdata_membership', []],
    ['opencivicdata_voteevent', voteEvents],
    ['opencivicdata_votecount', voteCounts],
    ['opencivicdata_personvote', personVotes],
    ['opencivicdata_person', [...persons.values()]],
    ['opencivicdata_personidentifier', []],
    ['opencivicdata_votesource', voteSources],
    ['opencivicdata_bill', billRows],
    ['opencivicdata_billabstract', abstracts],
    ['opencivicdata_billversion', versions],
    ['opencivicdata_billsponsorship', sponsorships],
    ['opencivicdata_billsource', billSources],
    ['opencivicdata_searchablebill', []],
    ['opencivicdata_billaction', billActions],
  ]);
  counts['api_bill_actions'] = billActions.length;
  for (const spec of DUMP_TABLES) {
    if (!rows.has(spec.table)) rows.set(spec.table, []);
  }
  return { rows, counts };
}

/**
 * `bills` as the dump's tables: each table's rows handed to the reader in order, as
 * `openDumpTables` hands the decoded rows of a byte range. The rows were fetched, so the transport
 * is `fetch`; no compressed bytes were read.
 */
export function apiTables(bills: readonly ApiBill[]): DumpTables & { readonly counts: Counts } {
  const { rows, counts } = apiTableRows(bills);
  return {
    transport: 'fetch',
    counts,
    read(table, keep, onRow): Promise<TableRead> {
      const list = rows.get(table) ?? [];
      for (const row of list) {
        if (keep(row)) onRow(row);
      }
      return Promise.resolve({ rows: list.length, bytes: 0, sha256: null });
    },
  };
}

// --- The cursor ---

/** The cursor file, or an empty one when it is absent or unreadable. */
export async function readApiCursor(ctx: RunContext): Promise<ApiCursor> {
  try {
    return (await ctx.bucket.getJson(API_CURSOR_KEY, ApiCursorSchema)) ?? { states: {} };
  } catch (error) {
    if (!(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('records.api_cursor_unreadable', {});
    return { states: {} };
  }
}

/** Sets `state`'s cursor (and optional per-session bookmarks); called from the stage's `afterCommit`, after the state's `_meta.json`. */
export async function writeApiCursor(
  ctx: RunContext,
  state: string,
  updatedSince: string,
  sessionCursors?: Readonly<Record<string, string>>,
): Promise<void> {
  const current = await readApiCursor(ctx);
  const existingSessions = current.states[state]?.sessions;
  const mergedSessions =
    sessionCursors === undefined
      ? existingSessions
      : { ...(existingSessions ?? {}), ...sessionCursors };
  const next: ApiCursor = {
    states: {
      ...current.states,
      [state]: {
        updated_since: updatedSince,
        finished_at: ctx.now.toISOString(),
        ...(mergedSessions !== undefined && Object.keys(mergedSessions).length > 0
          ? { sessions: mergedSessions }
          : {}),
      },
    },
  };
  await writeRecordsState(ctx, API_CURSOR_KEY, [next], ApiCursorSchema);
}

// --- One state's daily read ---

/** Skip sessions whose end date is more than this many days before today. */
export const DAILY_SESSION_ENDED_MAX_DAYS = 60;

export type DailySessionRef = {
  readonly id: string;
  readonly start: string;
  readonly end: string | null;
};

export type DailyStateInput = {
  readonly state: string;
  /** `ocd-jurisdiction/country:us/state:<st>/government`. */
  readonly jurisdiction: string;
  /** The sessions (or bare session identifiers) of the state's daily records file. */
  readonly sessions: readonly (string | DailySessionRef)[];
  /** Requests for the whole state; OPENSTATES_DAILY_BUDGET when absent. */
  readonly budget?: number;
};

function isoDateOffset(today: string, deltaDays: number): string {
  const ms = Date.parse(`${today}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return today;
  return new Date(ms + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Orders sessions so the newest open session is queried first and skips sessions that ended more
 * than DAILY_SESSION_ENDED_MAX_DAYS days ago. Bare session id strings preserve caller order.
 */
export function orderDailySessions(
  sessions: readonly (string | DailySessionRef)[],
  today: string,
): string[] {
  if (sessions.every((entry): entry is string => typeof entry === 'string')) {
    return [...sessions];
  }
  const cutoff = isoDateOffset(today, -DAILY_SESSION_ENDED_MAX_DAYS);
  const indexed = sessions
    .map((entry, index) => ({
      entry:
        typeof entry === 'string' ? { id: entry, start: '', end: null as string | null } : entry,
      index,
    }))
    .filter(({ entry }) => entry.end === null || entry.end >= cutoff);
  indexed.sort((a, b) => {
    const aOpen = a.entry.end === null || a.entry.end >= today;
    const bOpen = b.entry.end === null || b.entry.end >= today;
    if (aOpen !== bOpen) return aOpen ? -1 : 1;
    if (!aOpen && !bOpen && a.entry.end !== b.entry.end) {
      return (b.entry.end ?? '').localeCompare(a.entry.end ?? '');
    }
    if (a.entry.start !== b.entry.start) {
      return b.entry.start.localeCompare(a.entry.start);
    }
    return b.index - a.index;
  });
  return indexed.map(({ entry }) => entry.id);
}

export type DailyRead =
  | { readonly skipped: 'no_key' }
  | {
      readonly skipped: null;
      /** The bills read, as the dump's tables. */
      readonly tables: DumpTables;
      readonly bills: number;
      readonly requests: number;
      /** True when every session's last page was read. */
      readonly complete: boolean;
      /** What ended the read early; a 429 ends the state's run. */
      readonly stop: UpdatedBillsStop | null;
      /** The `updated_since` this run read from (state default / earliest queried session). */
      readonly since: string;
      /** The cursor `writeApiCursor` writes after the state's `_meta.json`. */
      readonly nextCursor: string;
      /** Per-session bookmarks for this run's ordered sessions, passed to `writeApiCursor`. */
      readonly sessionCursors: Readonly<Record<string, string>>;
      readonly counts: Counts;
    };

function isoAt(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * Reads every session of a state from its own per-session bookmark (falling back to the state's
 * legacy `updated_since`, or the last DAILY_FIRST_SINCE_DAYS days when it has none), sharing one
 * budget. A session whose last page was read moves its own bookmark to the run's start less
 * CURSOR_OVERLAP_MS; a session the read stopped in moves its own bookmark to the `updated_at` of
 * its last bill read (the pages come oldest change first); an unreached session keeps its prior
 * bookmark without rewinding earlier sessions. A 429, the budget or any failure ends the state's
 * reading; what was read before it stands. Without the key nothing is read or requested.
 */
export async function readDailyBills(ctx: RunContext, input: DailyStateInput): Promise<DailyRead> {
  if (openstatesApiKey(ctx.env) === null) {
    return { skipped: 'no_key' };
  }
  const cursor = await readApiCursor(ctx);
  const stateEntry = cursor.states[input.state];
  const since =
    stateEntry?.updated_since ?? isoAt(ctx.now.getTime() - DAILY_FIRST_SINCE_DAYS * DAY_MS);
  const sinceMs = Date.parse(since);
  const finishedMs = ctx.now.getTime() - CURSOR_OVERLAP_MS;
  let left = Math.max(0, Math.floor(input.budget ?? OPENSTATES_DAILY_BUDGET));
  const bills: ApiBill[] = [];
  const counts: Counts = {};
  let requests = 0;
  let stop: UpdatedBillsStop | null = null;
  let nextMs = Number.POSITIVE_INFINITY;
  const sessionCursors: Record<string, string> = {};

  const orderedSessions = orderDailySessions(input.sessions, ctx.today);

  for (const session of orderedSessions) {
    const sessionSince = stateEntry?.sessions?.[session] ?? since;
    const sessionSinceMs = Date.parse(sessionSince);
    if (stop !== null) {
      sessionCursors[session] = sessionSince;
      nextMs = Math.min(nextMs, sessionSinceMs);
      continue;
    }
    const read = await readUpdatedBills(ctx, {
      jurisdiction: input.jurisdiction,
      session,
      since: sessionSince,
      budget: left,
    });
    if (read.skipped !== null) {
      return read;
    }
    requests += read.requests;
    left -= read.requests;
    appendAll(bills, read.bills);
    bump(counts, 'api_sessions_read');
    if (read.complete) {
      const advancedMs = Math.max(sessionSinceMs, finishedMs);
      sessionCursors[session] = isoAt(advancedMs);
      nextMs = Math.min(nextMs, advancedMs);
      continue;
    }
    stop = read.stop;
    bump(counts, `api_stop_${read.stop ?? 'failed'}`);
    const last = read.lastUpdatedAt === null ? Number.NaN : Date.parse(read.lastUpdatedAt);
    const advancedMs = Number.isFinite(last) ? Math.max(sessionSinceMs, last) : sessionSinceMs;
    sessionCursors[session] = isoAt(advancedMs);
    nextMs = Math.min(nextMs, advancedMs);
  }
  if (!Number.isFinite(nextMs)) {
    nextMs = orderedSessions.length === 0 ? sinceMs : finishedMs;
  }
  const tables = apiTables(bills);
  for (const [name, value] of Object.entries(tables.counts)) bump(counts, name, value);
  counts['api_requests'] = requests;
  ctx.log.info('records.openstates_api_read', {
    state: input.state,
    requests,
    bills: tables.counts['api_bills'] ?? 0,
    voteEvents: tables.counts['api_vote_events'] ?? 0,
    complete: stop === null,
  });
  return {
    skipped: null,
    tables,
    bills: tables.counts['api_bills'] ?? 0,
    requests,
    complete: stop === null,
    stop,
    since,
    nextCursor: isoAt(Math.max(sinceMs, nextMs)),
    sessionCursors,
    counts,
  };
}

// --- Reconciling with the monthly dump ---

export type MemberVoteConflict = {
  readonly source_key: string;
  readonly dump_option: MemberVoteRow['option'];
  readonly daily_option: MemberVoteRow['option'];
};

/**
 * The member votes of a state's monthly output and its daily rows, merged by key: a row both hold
 * keeps the dump's option, and a different option is a conflict for the state's run report; a row
 * only the daily read holds is added for an eligible new roll call. Sorted by key.
 */
export function reconcileMemberVotes(
  dump: readonly MemberVoteRow[],
  daily: readonly MemberVoteRow[],
  newRollCalls?: ReadonlySet<string>,
): {
  readonly rows: readonly MemberVoteRow[];
  readonly added: number;
  readonly conflicts: readonly MemberVoteConflict[];
} {
  const byKey = new Map<string, MemberVoteRow>();
  for (const row of dump) byKey.set(row.source_key, row);
  const conflicts: MemberVoteConflict[] = [];
  let added = 0;
  for (const row of daily) {
    const kept = byKey.get(row.source_key);
    if (kept === undefined) {
      // Never restore a vote withheld in an authoritative monthly event from an older cache.
      if (newRollCalls && !newRollCalls.has(row.roll_call_key)) continue;
      byKey.set(row.source_key, row);
      added += 1;
    } else if (kept.option !== row.option) {
      conflicts.push({
        source_key: row.source_key,
        dump_option: kept.option,
        daily_option: row.option,
      });
    }
  }
  const rows = [...byKey.values()].sort((a, b) =>
    a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0,
  );
  return { rows, added, conflicts };
}

// --- Daily executive bill actions bridge ---

/** Prefix under `pipeline-state/records/` holding daily executive bill actions per state. */
export const DAILY_EXECUTIVE_ACTIONS_PREFIX = `${RECORDS_PREFIXES.state}daily-executive-actions/`;

export const DailyExecutiveActionsSnapshotSchema = z.strictObject({
  state: StateCodeSchema,
  updated_at: IsoInstantSchema,
  bills: z.record(
    z.string().min(1),
    z.strictObject({
      identifier: z.string(),
      title: z.string(),
      sourceUrl: z.string().nullable(),
    }),
  ),
  actions: z.array(
    z.strictObject({
      billId: z.string().min(1),
      description: z.string(),
      date: z.string(),
      classification: z.array(z.string()),
      order: z.int().nullable(),
    }),
  ),
});
export type DailyExecutiveActionsSnapshot = z.infer<typeof DailyExecutiveActionsSnapshotSchema>;

/** Bucket key for one state's latest daily executive bill actions snapshot. */
export function dailyExecutiveActionsKey(state: string): string {
  return `${DAILY_EXECUTIVE_ACTIONS_PREFIX}${state.toLowerCase()}.json`;
}

/**
 * Merges and writes a state's daily executive bill actions (extracted from changed Open States
 * bills) so `records-executive --daily` can convert them into signing and veto rows immediately.
 */
export async function writeDailyExecutiveActions(
  ctx: RunContext,
  state: string,
  inputs: {
    readonly bills: ReadonlyMap<
      string,
      { readonly identifier: string; readonly title: string; readonly sourceUrl: string | null }
    >;
    readonly actions: readonly {
      readonly billId: string;
      readonly description: string;
      readonly date: string;
      readonly classification: readonly string[];
      readonly order: number | null;
    }[];
  },
): Promise<void> {
  const existing = await readDailyExecutiveActions(ctx, state);
  const bills: Record<string, { identifier: string; title: string; sourceUrl: string | null }> = {
    ...(existing?.bills ?? {}),
  };
  for (const [id, bill] of inputs.bills) {
    bills[id] = { identifier: bill.identifier, title: bill.title, sourceUrl: bill.sourceUrl };
  }
  const seen = new Set<string>();
  const actions: DailyExecutiveActionsSnapshot['actions'][number][] = [];
  for (const list of [existing?.actions ?? [], inputs.actions]) {
    for (const action of list) {
      const dedupeKey = `${action.billId}|${action.date}|${action.classification.join(',')}|${action.description}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      actions.push({
        billId: action.billId,
        description: action.description,
        date: action.date,
        classification: [...action.classification],
        order: action.order,
      });
    }
  }
  const payload: DailyExecutiveActionsSnapshot = {
    state,
    updated_at: ctx.now.toISOString(),
    bills,
    actions,
  };
  await writeRecordsState(
    ctx,
    dailyExecutiveActionsKey(state),
    [payload],
    DailyExecutiveActionsSnapshotSchema,
  );
}

/** Reads a state's daily executive bill actions snapshot, or null when absent or unreadable. */
export async function readDailyExecutiveActions(
  ctx: RunContext,
  state: string,
): Promise<DailyExecutiveActionsSnapshot | null> {
  try {
    return await ctx.bucket.getJson(
      dailyExecutiveActionsKey(state),
      DailyExecutiveActionsSnapshotSchema,
    );
  } catch (error) {
    if (!(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('records.daily_executive_actions_unreadable', { state });
    return null;
  }
}

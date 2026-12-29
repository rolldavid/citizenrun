// PIPE-records-openstates: each dump table read once, its rows split by state and
// filtered to the requested states' chambers and window. A vote's `voter_name` is read only to
// tell a parser artefact and is never kept.
//
// Two readers share the filters. `extractStates` keeps every kept row of a state at once.
// `readStateSessions` (D-1024) reads the tables once as well, but sets each kept row aside on
// disk by its session as it streams, then hands the sessions over one at a time, in date order,
// so the rows held at once never exceed one session's.
import { appendFileSync, createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Logger } from '@citizenrun/shared';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import type { DumpTables, TableRead } from '../sources/openstates-dump/source.ts';
import type { DumpRow, DumpTableName } from '../sources/openstates-dump/tables.ts';
import { DUMP_TABLES } from '../sources/openstates-dump/tables.ts';
import { bump, fullDate, isArtefactRow, resolveRollCallVoteDate } from './openstates-build.ts';
import type { Counts, RawBill, RawEvent, RawMembership } from './openstates-build.ts';
import { chamberBodyKey, stateJurisdictionId } from './openstates-jurisdictions.ts';

export { stateJurisdictionId };

/** The first day of the window when a body's `window_from` is not known. */
export const DEFAULT_WINDOW_FROM = '2023-01-01';

export type StateExtract = {
  readonly state: string;
  /** Session id to its identifier. */
  readonly sessions: Map<string, string>;
  /** Chamber organization id to its body key. */
  readonly chambers: Map<string, string>;
  /** The kept vote events, in table order. */
  readonly events: RawEvent[];
  /** The bills the kept vote events name. */
  readonly bills: Map<string, RawBill>;
  readonly counts: Counts;
};

export type DumpExtract = {
  readonly states: ReadonlyMap<string, StateExtract>;
  /** Party organization id to its name (any jurisdiction). */
  readonly partyOrgs: ReadonlyMap<string, string>;
  /** Person id to their party and chamber memberships. */
  readonly memberships: ReadonlyMap<string, readonly RawMembership[]>;
  /** The person ids of the linked voters that the person table holds. */
  readonly personIds: ReadonlySet<string>;
  readonly tables: Readonly<Record<string, TableRead>>;
};

export type ExtractInput = {
  readonly state: string;
  /** The state's `source: openstates` bodies of `bodies.yaml`. */
  readonly bodies: readonly RecordsBodyEntry[];
};

const isTrue = (value: string | null): boolean => value === 't' || value === 'true';

/** A session of a state as the dump's session table gives it. */
export type DumpSession = {
  readonly id: string;
  readonly identifier: string;
  /** `start_date` as a full date; null when the dump has none. */
  readonly startDate: string | null;
  /** `end_date` as a full date; null when the dump has none. */
  readonly endDate: string | null;
};

type Handler = { keep: (row: DumpRow) => boolean; onRow: (row: DumpRow) => void };
type Handlers = Partial<Record<DumpTableName, Handler>>;

/** What every reader learns from the jurisdiction, session, organization and membership tables. */
type Scope = {
  readonly byJurisdiction: ReadonlyMap<string, ExtractInput>;
  readonly states: ReadonlyMap<string, StateExtract>;
  /** Body key to the first day of its window. */
  readonly windowFrom: ReadonlyMap<string, string>;
  readonly sessionState: Map<string, StateExtract>;
  readonly sessionInfo: Map<string, DumpSession>;
  readonly chamberState: Map<string, StateExtract>;
  readonly otherOrgState: Map<string, StateExtract>;
  readonly partyOrgs: Map<string, string>;
  readonly memberships: Map<string, RawMembership[]>;
  readonly seenJurisdictions: Set<string>;
};

function createScope(inputs: readonly ExtractInput[]): Scope {
  const byJurisdiction = new Map<string, ExtractInput>();
  const states = new Map<string, StateExtract>();
  const windowFrom = new Map<string, string>();
  for (const input of inputs) {
    byJurisdiction.set(stateJurisdictionId(input.state), input);
    const counts: Counts = {};
    for (const body of input.bodies) {
      windowFrom.set(body.key, body.window_from ?? DEFAULT_WINDOW_FROM);
      if (body.window_from === null) bump(counts, 'window_from_unknown');
    }
    states.set(input.state, {
      state: input.state,
      sessions: new Map(),
      chambers: new Map(),
      events: [],
      bills: new Map(),
      counts,
    });
  }
  return {
    byJurisdiction,
    states,
    windowFrom,
    sessionState: new Map(),
    sessionInfo: new Map(),
    chamberState: new Map(),
    otherOrgState: new Map(),
    partyOrgs: new Map(),
    memberships: new Map(),
    seenJurisdictions: new Set(),
  };
}

function stateOf(scope: Scope, jurisdictionId: string | null): StateExtract | null {
  const input = scope.byJurisdiction.get(jurisdictionId ?? '');
  return input === undefined ? null : (scope.states.get(input.state) ?? null);
}

/** The handlers of the four tables read before the vote events. */
function scopeHandlers(scope: Scope): Handlers {
  return {
    opencivicdata_jurisdiction: {
      keep: (row) => scope.byJurisdiction.has(row['id'] ?? ''),
      onRow: (row) => {
        scope.seenJurisdictions.add(row['id'] ?? '');
      },
    },
    opencivicdata_legislativesession: {
      keep: (row) => stateOf(scope, row['jurisdiction_id'] ?? null) !== null,
      onRow: (row) => {
        const state = stateOf(scope, row['jurisdiction_id'] ?? null);
        const id = row['id'] ?? '';
        if (state === null || id === '') return;
        const identifier = row['identifier'] ?? '';
        state.sessions.set(id, identifier);
        scope.sessionState.set(id, state);
        scope.sessionInfo.set(id, {
          id,
          identifier,
          startDate: fullDate((row['start_date'] ?? '').slice(0, 10)),
          endDate: fullDate((row['end_date'] ?? '').slice(0, 10)),
        });
      },
    },
    opencivicdata_organization: {
      keep: (row) =>
        row['classification'] === 'party' ||
        stateOf(scope, row['jurisdiction_id'] ?? null) !== null,
      onRow: (row) => {
        const id = row['id'] ?? '';
        if (row['classification'] === 'party') {
          scope.partyOrgs.set(id, row['name'] ?? '');
          return;
        }
        const state = stateOf(scope, row['jurisdiction_id'] ?? null);
        if (state === null) return;
        const input = scope.byJurisdiction.get(row['jurisdiction_id'] ?? '');
        const registered = new Set((input?.bodies ?? []).map((body) => body.key));
        const key = chamberBodyKey(state.state, row['classification'] ?? '', { registered });
        if (key !== null && registered.has(key)) {
          state.chambers.set(id, key);
          scope.chamberState.set(id, state);
        } else {
          scope.otherOrgState.set(id, state);
        }
      },
    },
    opencivicdata_membership: {
      keep: (row) =>
        scope.partyOrgs.has(row['organization_id'] ?? '') ||
        scope.chamberState.has(row['organization_id'] ?? ''),
      onRow: (row) => {
        const person = row['person_id'];
        if (person === null || person === undefined || person === '') return;
        const list = scope.memberships.get(person) ?? [];
        list.push({
          orgId: row['organization_id'] ?? '',
          start: row['start_date'] ?? null,
          end: row['end_date'] ?? null,
        });
        scope.memberships.set(person, list);
      },
    },
  };
}

/** A vote event row of one of the scope's organizations (the vote event table's filter). */
function voteEventOfScope(scope: Scope, row: DumpRow): boolean {
  const orgId = row['organization_id'] ?? '';
  return scope.chamberState.has(orgId) || scope.otherOrgState.has(orgId);
}

/**
 * The vote event of a kept chamber, in its state's session and on or after its body's
 * `window_from`; null, with the reason counted in the state's counts, for any other row.
 */
function keptEvent(
  scope: Scope,
  row: DumpRow,
): { readonly state: StateExtract; readonly event: RawEvent } | null {
  const orgId = row['organization_id'] ?? '';
  const other = scope.otherOrgState.get(orgId);
  if (other !== undefined) {
    bump(other.counts, 'vote_events_other_org');
    return null;
  }
  const state = scope.chamberState.get(orgId);
  let bodyKey = state?.chambers.get(orgId);
  if (state === undefined || bodyKey === undefined) return null;
  let effectiveOrgId = orgId;
  const dedupeKey = row['dedupe_key'] ?? null;
  // DL-S21-C8: Open States files 764 RI House roll calls on Senate bills under the Senate org,
  // while their source URL / dedupe_key explicitly carries `/HVotes/votereport.asp`.
  if (
    bodyKey === 'ri-senate' &&
    dedupeKey !== null &&
    /\/HVotes\/votereport\.asp\b/i.test(dedupeKey)
  ) {
    const houseOrg = [...state.chambers.entries()].find(([, key]) => key === 'ri-house')?.[0];
    if (houseOrg !== undefined) {
      effectiveOrgId = houseOrg;
      bodyKey = 'ri-house';
      bump(state.counts, 'ri_house_rehomed');
    }
  }
  const sessionId = row['legislative_session_id'] ?? '';
  if (scope.sessionState.get(sessionId) !== state) {
    bump(state.counts, 'vote_events_no_session');
    return null;
  }
  const startDateRaw = row['start_date'] ?? null;
  const resolvedDate = resolveRollCallVoteDate(state.state, startDateRaw);
  const voteDate = resolvedDate.date;
  if (voteDate === null) {
    bump(state.counts, 'vote_events_no_date');
    return null;
  }
  if (voteDate < (scope.windowFrom.get(bodyKey) ?? DEFAULT_WINDOW_FROM)) {
    bump(state.counts, 'vote_events_before_window');
    return null;
  }
  if (resolvedDate.shifted) {
    bump(state.counts, 'vote_events_utc_date_shifted');
  }
  return {
    state,
    event: {
      id: row['id'] ?? '',
      orgId: effectiveOrgId,
      bodyKey,
      sessionId,
      motionText: row['motion_text'] ?? null,
      motionClassification: row['motion_classification'] ?? null,
      voteDate,
      startDateRaw,
      identifier: row['identifier'] ?? null,
      dedupeKey,
      result: row['result'] ?? null,
      billId: row['bill_id'] ?? null,
      counts: new Map(),
      votes: [],
      sources: [],
    },
  };
}

/**
 * Kentucky House has 100 seats and Kentucky Senate has 38 (with occasional 39-40 named voters on
 * mid-session replacements). Infer chamber from named-voter count (>= 60 = House, 1..59 = Senate)
 * so swapped Open States chamber assignments are re-homed accurately.
 */
const KY_HOUSE_MIN_NAMED_VOTERS = 60;

function countNamedVoters(votes: readonly RawEvent['votes'][number][]): number {
  const linked = new Set<string>();
  let unlinked = 0;
  for (const vote of votes) {
    if (vote.artefact) continue;
    if (vote.voterId !== null) linked.add(vote.voterId);
    else unlinked += 1;
  }
  return linked.size + unlinked;
}

function rehomeKentuckyEvents(
  state: string,
  events: RawEvent[],
  chambers: ReadonlyMap<string, string>,
  counts: Counts,
): void {
  if (state !== 'KY') return;
  let houseOrg: string | undefined;
  let senateOrg: string | undefined;
  for (const [orgId, key] of chambers.entries()) {
    if (key === 'ky-house') houseOrg = orgId;
    else if (key === 'ky-senate') senateOrg = orgId;
  }
  if (houseOrg === undefined || senateOrg === undefined) return;
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];
    if (event === undefined) continue;
    const named = countNamedVoters(event.votes);
    if (named === 0) continue;
    const inferredBody = named >= KY_HOUSE_MIN_NAMED_VOTERS ? 'ky-house' : 'ky-senate';
    if (inferredBody === event.bodyKey) continue;
    const targetOrg = inferredBody === 'ky-house' ? houseOrg : senateOrg;
    events[i] = { ...event, orgId: targetOrg, bodyKey: inferredBody };
    bump(counts, 'ky_chamber_rehomed');
  }
}

/** A vote count row's value: a non-negative safe integer, else null (the row is dropped). */
function countValue(row: DumpRow): number | null {
  const value = Number(row['value'] ?? '');
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** A non-empty `url`, else null. */
function urlOf(row: DumpRow): string | null {
  const url = row['url'];
  return url === null || url === undefined || url === '' ? null : url;
}

function billOf(row: DumpRow): RawBill {
  return {
    id: row['id'] ?? '',
    identifier: row['identifier'] ?? null,
    title: row['title'] ?? null,
    classification: row['classification'] ?? null,
    subject: row['subject'] ?? null,
    sessionId: row['legislative_session_id'] ?? null,
    fromOrgId: row['from_organization_id'] ?? null,
    latestActionDescription: row['latest_action_description'] ?? null,
    latestActionDate: row['latest_action_date'] ?? null,
    latestPassageDate: row['latest_passage_date'] ?? null,
    abstracts: [],
    versions: [],
    sponsors: [],
    sources: [],
  };
}

function sponsorOf(row: DumpRow): RawBill['sponsors'][number] {
  const personId = row['person_id'] ?? null;
  return { primary: isTrue(row['primary'] ?? null), personId: personId === '' ? null : personId };
}

/** Reads every table of DUMP_TABLES that has rows to read and a handler, in order. */
async function readTables(
  tables: DumpTables,
  handlers: Handlers,
  log: Logger,
): Promise<Record<string, TableRead>> {
  const reads: Record<string, TableRead> = {};
  for (const spec of DUMP_TABLES) {
    const handler = handlers[spec.table];
    if (!spec.readsRows || handler === undefined) continue;
    const read = await tables.read(spec.table, handler.keep, handler.onRow);
    reads[spec.table] = read;
    log.info('records.openstates_table', {
      table: spec.table,
      rows: read.rows,
      bytes: read.bytes,
    });
  }
  return reads;
}

/** Counts `jurisdiction_missing` for each requested state the dump does not hold. */
function countMissingJurisdictions(scope: Scope): void {
  for (const [jurisdictionId, input] of scope.byJurisdiction) {
    const state = scope.states.get(input.state);
    if (state !== undefined && !scope.seenJurisdictions.has(jurisdictionId)) {
      bump(state.counts, 'jurisdiction_missing');
    }
  }
}

/**
 * Reads every table of DUMP_TABLES that has rows to read, in order, once for all `inputs`, and
 * returns each state's kept rows. A state whose jurisdiction is absent keeps nothing.
 */
export async function extractStates(
  tables: DumpTables,
  inputs: readonly ExtractInput[],
  log: Logger,
): Promise<DumpExtract> {
  const scope = createScope(inputs);
  const events = new Map<string, { state: StateExtract; event: RawEvent }>();
  const voterIds = new Set<string>();
  const personIds = new Set<string>();
  const bills = new Map<string, RawBill>();
  const billState = new Map<string, StateExtract>();

  const handlers: Handlers = {
    ...scopeHandlers(scope),
    opencivicdata_voteevent: {
      keep: (row) => voteEventOfScope(scope, row),
      onRow: (row) => {
        const found = keptEvent(scope, row);
        if (found === null) return;
        const { state, event } = found;
        if (events.has(event.id)) return;
        events.set(event.id, { state, event });
        state.events.push(event);
        if (event.billId !== null) billState.set(event.billId, state);
      },
    },
    opencivicdata_votecount: {
      keep: (row) => events.has(row['vote_event_id'] ?? ''),
      onRow: (row) => {
        const found = events.get(row['vote_event_id'] ?? '');
        const value = countValue(row);
        if (found === undefined || value === null) return;
        const option = row['option'] ?? '';
        found.event.counts.set(option, (found.event.counts.get(option) ?? 0) + value);
      },
    },
    opencivicdata_personvote: {
      keep: (row) => events.has(row['vote_event_id'] ?? ''),
      onRow: (row) => {
        const found = events.get(row['vote_event_id'] ?? '');
        if (found === undefined) return;
        const voterId = row['voter_id'] === '' ? null : (row['voter_id'] ?? null);
        if (voterId !== null) voterIds.add(voterId);
        found.event.votes.push({
          option: row['option'] ?? '',
          voterId,
          artefact: isArtefactRow(voterId, row['voter_name'] ?? null),
        });
      },
    },
    opencivicdata_person: {
      keep: (row) => voterIds.has(row['id'] ?? ''),
      onRow: (row) => {
        personIds.add(row['id'] ?? '');
      },
    },
    opencivicdata_votesource: {
      keep: (row) => events.has(row['vote_event_id'] ?? ''),
      onRow: (row) => {
        const url = urlOf(row);
        if (url !== null) events.get(row['vote_event_id'] ?? '')?.event.sources.push(url);
      },
    },
    opencivicdata_bill: {
      keep: (row) => billState.has(row['id'] ?? ''),
      onRow: (row) => {
        const id = row['id'] ?? '';
        const state = billState.get(id);
        if (state === undefined || bills.has(id)) return;
        const bill = billOf(row);
        bills.set(id, bill);
        state.bills.set(id, bill);
      },
    },
    opencivicdata_billabstract: {
      keep: (row) => bills.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        bills
          .get(row['bill_id'] ?? '')
          ?.abstracts.push({ id: row['id'] ?? '', text: row['abstract'] ?? '' });
      },
    },
    opencivicdata_billversion: {
      keep: (row) => bills.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        bills
          .get(row['bill_id'] ?? '')
          ?.versions.push({ date: row['date'] ?? null, note: row['note'] ?? null });
      },
    },
    opencivicdata_billsponsorship: {
      keep: (row) => bills.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        bills.get(row['bill_id'] ?? '')?.sponsors.push(sponsorOf(row));
      },
    },
    opencivicdata_billsource: {
      keep: (row) => bills.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        const url = urlOf(row);
        if (url !== null) bills.get(row['bill_id'] ?? '')?.sources.push(url);
      },
    },
  };

  const reads = await readTables(tables, handlers, log);
  countMissingJurisdictions(scope);
  for (const state of scope.states.values()) {
    rehomeKentuckyEvents(state.state, state.events, state.chambers, state.counts);
  }
  return {
    states: scope.states,
    partyOrgs: scope.partyOrgs,
    memberships: scope.memberships,
    personIds,
    tables: reads,
  };
}

// --- Rows per session and per year (D-1024) ---

/** One session's kept rows: its roll calls, member votes and the bills they name. */
export type SessionTally = {
  readonly sessionId: string;
  readonly identifier: string;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly voteEvents: number;
  readonly memberVotes: number;
  readonly bills: number;
  /** The first and last kept vote dates; null when the session kept no vote event. */
  readonly firstVoteDate: string | null;
  readonly lastVoteDate: string | null;
};

/** One calendar year's kept vote events and member votes, by vote date. */
export type YearTally = {
  readonly year: number;
  readonly voteEvents: number;
  readonly memberVotes: number;
};

export type StateTallies = {
  /** In session order: by start date, else first kept vote date, then identifier and id. */
  readonly sessions: readonly SessionTally[];
  /** By year, oldest first. */
  readonly years: readonly YearTally[];
  /** The year of the oldest kept vote event; null when none was kept. */
  readonly earliestVoteYear: number | null;
};

type MutableTally = {
  voteEvents: number;
  memberVotes: number;
  bills: Set<string>;
  first: string | null;
  last: string | null;
};

const emptyTally = (): MutableTally => ({
  voteEvents: 0,
  memberVotes: 0,
  bills: new Set(),
  first: null,
  last: null,
});

/** The sort key of a session: its start date, else its first kept vote date, else its end date. */
function sessionSortKey(
  session: DumpSession,
  firstVoteDate: string | null,
): readonly [string, string, string] {
  return [
    session.startDate ?? firstVoteDate ?? session.endDate ?? '9999-12-31',
    session.identifier,
    session.id,
  ];
}

function compareKeys(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? '';
    const y = b[i] ?? '';
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function finishTallies(
  bySession: ReadonlyMap<string, MutableTally>,
  info: (sessionId: string) => DumpSession,
  byYear: ReadonlyMap<number, { voteEvents: number; memberVotes: number }>,
): StateTallies {
  const sessions = [...bySession]
    .map(([sessionId, tally]): SessionTally => {
      const session = info(sessionId);
      return {
        sessionId,
        identifier: session.identifier,
        startDate: session.startDate,
        endDate: session.endDate,
        voteEvents: tally.voteEvents,
        memberVotes: tally.memberVotes,
        bills: tally.bills.size,
        firstVoteDate: tally.first,
        lastVoteDate: tally.last,
      };
    })
    .sort((a, b) =>
      compareKeys(
        sessionSortKey(info(a.sessionId), a.firstVoteDate),
        sessionSortKey(info(b.sessionId), b.firstVoteDate),
      ),
    );
  const years = [...byYear]
    .map(([year, tally]): YearTally => ({ year, ...tally }))
    .sort((a, b) => a.year - b.year);
  const earliest = years.find((year) => year.voteEvents > 0);
  return { sessions, years, earliestVoteYear: earliest?.year ?? null };
}

function addEvent(
  bySession: Map<string, MutableTally>,
  byYear: Map<number, { voteEvents: number; memberVotes: number }>,
  event: RawEvent,
  bills: ReadonlyMap<string, RawBill>,
): void {
  const tally = bySession.get(event.sessionId) ?? emptyTally();
  bySession.set(event.sessionId, tally);
  tally.voteEvents += 1;
  tally.memberVotes += event.votes.length;
  if (event.billId !== null && bills.has(event.billId)) tally.bills.add(event.billId);
  if (tally.first === null || event.voteDate < tally.first) tally.first = event.voteDate;
  if (tally.last === null || event.voteDate > tally.last) tally.last = event.voteDate;
  const year = Number(event.voteDate.slice(0, 4));
  const yearTally = byYear.get(year) ?? { voteEvents: 0, memberVotes: 0 };
  yearTally.voteEvents += 1;
  yearTally.memberVotes += event.votes.length;
  byYear.set(year, yearTally);
}

/**
 * A state's kept vote events, member votes and named bills per session and per year, from an
 * extraction that holds them all (`extractStates`). Sessions with no kept vote event are not
 * listed.
 */
export function tallyExtract(extract: StateExtract): StateTallies {
  const bySession = new Map<string, MutableTally>();
  const byYear = new Map<number, { voteEvents: number; memberVotes: number }>();
  for (const event of extract.events) addEvent(bySession, byYear, event, extract.bills);
  return finishTallies(
    bySession,
    (id) => ({ id, identifier: extract.sessions.get(id) ?? '', startDate: null, endDate: null }),
    byYear,
  );
}

// --- One session at a time (D-1024) ---

/** One session's kept rows, as a state's extraction holding that session alone. */
export type SessionExtract = StateExtract & {
  readonly session: DumpSession;
  /** The session's place among the state's sessions handed over, from 0, in date order. */
  readonly order: number;
};

/** What every session of a read shares: the parties, the memberships and the person ids. */
export type SessionShared = {
  readonly partyOrgs: ReadonlyMap<string, string>;
  readonly memberships: ReadonlyMap<string, readonly RawMembership[]>;
  readonly personIds: ReadonlySet<string>;
};

/** A state after its sessions were handed over. */
export type StateSessions = {
  readonly state: string;
  /** Every session of the state in the dump, id to identifier. */
  readonly sessions: ReadonlyMap<string, string>;
  /** Chamber organization id to its body key. */
  readonly chambers: ReadonlyMap<string, string>;
  /** The counts of the read: rows dropped by the window, the session or the date. */
  readonly counts: Counts;
  /**
   * Rows per session and per year. Every session that ends on or after the state's earliest
   * `window_from`, or has no end date, is listed, with zeros when it kept nothing.
   */
  readonly tallies: StateTallies;
};

export type SessionsRead = SessionShared & {
  readonly states: ReadonlyMap<string, StateSessions>;
  readonly tables: Readonly<Record<string, TableRead>>;
};

/** Called with each session's rows; the next session is read only once it settles. */
export type SessionSink = (session: SessionExtract, shared: SessionShared) => Promise<void> | void;

export type SessionReaderOptions = {
  readonly log: Logger;
  /** The folder in which the run's spool folder is made and removed; the system's by default. */
  readonly spoolDir?: string;
  /**
   * Test seam: called with the number of session rows held in memory each time it changes. A row
   * is a vote event, a vote count, a member vote, a vote source, a bill or a bill's abstract,
   * version, sponsorship or source.
   */
  readonly onHeld?: (rows: number) => void;
};

/** A kept row set aside for its session, one JSON array per line. */
type SpoolRecord =
  | readonly [
      'e',
      id: string,
      orgId: string,
      bodyKey: string,
      sessionId: string,
      motionText: string | null,
      motionClassification: string | null,
      voteDate: string,
      result: string | null,
      billId: string | null,
      startDateRaw: string | null,
      identifier: string | null,
      dedupeKey: string | null,
    ]
  | readonly ['c', eventId: string, option: string, value: number]
  | readonly ['v', eventId: string, option: string, voterId: string | null, artefact: boolean]
  | readonly ['s', eventId: string, url: string]
  | readonly [
      'b',
      id: string,
      identifier: string | null,
      title: string | null,
      classification: string | null,
      subject: string | null,
      sessionId: string | null,
      fromOrgId: string | null,
      latestActionDescription?: string | null,
      latestActionDate?: string | null,
      latestPassageDate?: string | null,
    ]
  | readonly ['ba', billId: string, id: string, text: string]
  | readonly ['bv', billId: string, date: string | null, note: string | null]
  | readonly ['bp', billId: string, primary: boolean, personId: string | null]
  | readonly ['bs', billId: string, url: string];

/** The characters the spool buffers across every session before it appends them to disk. */
const SPOOL_BUFFER_CHARS = 4 * 1024 * 1024;

type SpoolFile = { readonly path: string; parts: string[]; rows: number };

/** The kept rows of every session, appended to one file per session as the tables stream. */
class Spool {
  readonly #root: string;
  readonly #files = new Map<string, SpoolFile>();
  #chars = 0;

  constructor(root: string) {
    this.#root = root;
  }

  add(sessionId: string, record: SpoolRecord): void {
    let file = this.#files.get(sessionId);
    if (file === undefined) {
      file = {
        path: join(this.#root, `session-${String(this.#files.size)}.jsonl`),
        parts: [],
        rows: 0,
      };
      this.#files.set(sessionId, file);
    }
    const line = `${JSON.stringify(record)}\n`;
    file.parts.push(line);
    file.rows += 1;
    this.#chars += line.length;
    if (this.#chars >= SPOOL_BUFFER_CHARS) this.flush();
  }

  flush(): void {
    for (const file of this.#files.values()) {
      if (file.parts.length === 0) continue;
      appendFileSync(file.path, file.parts.join(''));
      file.parts = [];
    }
    this.#chars = 0;
  }

  file(sessionId: string): SpoolFile | undefined {
    return this.#files.get(sessionId);
  }
}

/** The session rows held in memory, reported through the test seam. */
class Held {
  #rows = 0;
  readonly #report: ((rows: number) => void) | undefined;

  constructor(report: ((rows: number) => void) | undefined) {
    this.#report = report;
  }

  add(): void {
    this.#rows += 1;
    this.#report?.(this.#rows);
  }

  release(): void {
    this.#rows = 0;
    this.#report?.(0);
  }
}

/** Reads one session's spool file back into a session extraction. */
async function readSpooled(
  path: string,
  state: StateExtract,
  session: DumpSession,
  order: number,
  held: Held,
): Promise<SessionExtract> {
  const events = new Map<string, RawEvent>();
  const bills = new Map<string, RawBill>();
  const out: SessionExtract = {
    state: state.state,
    sessions: state.sessions,
    chambers: state.chambers,
    events: [],
    bills,
    counts: {},
    session,
    order,
  };
  const lines = createInterface({
    input: createReadStream(path, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    if (line === '') continue;
    const record = JSON.parse(line) as SpoolRecord;
    held.add();
    switch (record[0]) {
      case 'e': {
        const [, id, orgId, bodyKey, sessionId, motionText, motionClassification, voteDate] =
          record;
        const event: RawEvent = {
          id,
          orgId,
          bodyKey,
          sessionId,
          motionText,
          motionClassification,
          voteDate,
          result: record[8],
          billId: record[9],
          startDateRaw: record[10] ?? null,
          identifier: record[11] ?? null,
          dedupeKey: record[12] ?? null,
          counts: new Map(),
          votes: [],
          sources: [],
        };
        events.set(id, event);
        out.events.push(event);
        break;
      }
      case 'c': {
        const [, eventId, option, value] = record;
        const event = events.get(eventId);
        event?.counts.set(option, (event.counts.get(option) ?? 0) + value);
        break;
      }
      case 'v': {
        const [, eventId, option, voterId, artefact] = record;
        events.get(eventId)?.votes.push({ option, voterId, artefact });
        break;
      }
      case 's':
        events.get(record[1])?.sources.push(record[2]);
        break;
      case 'b': {
        const [
          ,
          id,
          identifier,
          title,
          classification,
          subject,
          sessionId,
          fromOrgId,
          latestActionDescription,
          latestActionDate,
          latestPassageDate,
        ] = record;
        bills.set(id, {
          id,
          identifier,
          title,
          classification,
          subject,
          sessionId,
          fromOrgId,
          latestActionDescription: latestActionDescription ?? null,
          latestActionDate: latestActionDate ?? null,
          latestPassageDate: latestPassageDate ?? null,
          abstracts: [],
          versions: [],
          sponsors: [],
          sources: [],
        });
        break;
      }
      case 'ba':
        bills.get(record[1])?.abstracts.push({ id: record[2], text: record[3] });
        break;
      case 'bv':
        bills.get(record[1])?.versions.push({ date: record[2], note: record[3] });
        break;
      case 'bp':
        bills.get(record[1])?.sponsors.push({ primary: record[2], personId: record[3] });
        break;
      case 'bs':
        bills.get(record[1])?.sources.push(record[2]);
        break;
    }
  }
  return out;
}

/** The earliest `window_from` of a state's bodies. */
function earliestWindow(scope: Scope, input: ExtractInput): string {
  let earliest: string | null = null;
  for (const body of input.bodies) {
    const from = scope.windowFrom.get(body.key) ?? DEFAULT_WINDOW_FROM;
    if (earliest === null || from < earliest) earliest = from;
  }
  return earliest ?? DEFAULT_WINDOW_FROM;
}

/**
 * Reads every table of DUMP_TABLES that has rows to read once for all `inputs`, with the filters
 * of `extractStates`, and sets each kept row aside on disk by its session as the table streams.
 * Then, state by state in input order and session by session in date order (start date, else
 * the first kept vote date), reads one session's rows back, hands them to `onSession`, waits for
 * it to settle, and drops them before the next session is read. Within a session the vote events
 * keep their table order. The spool folder is removed when the read ends, whether or not it
 * succeeded; an error from `onSession` stops the read and is thrown.
 */
export async function readStateSessions(
  tables: DumpTables,
  inputs: readonly ExtractInput[],
  onSession: SessionSink,
  opts: SessionReaderOptions,
): Promise<SessionsRead> {
  const scope = createScope(inputs);
  const root = await mkdtemp(join(opts.spoolDir ?? tmpdir(), 'openstates-sessions-'));
  try {
    const spool = new Spool(root);
    const eventSession = new Map<string, string>();
    const billSessions = new Map<string, Set<string>>();
    const keptBills = new Set<string>();
    const voterIds = new Set<string>();
    const personIds = new Set<string>();
    const firstVoteDate = new Map<string, string>();
    /** A bill row and its sub-rows go to every session whose kept vote events name the bill. */
    const toBillSessions = (billId: string, record: SpoolRecord): void => {
      for (const sessionId of billSessions.get(billId) ?? []) spool.add(sessionId, record);
    };

    const handlers: Handlers = {
      ...scopeHandlers(scope),
      opencivicdata_voteevent: {
        keep: (row) => voteEventOfScope(scope, row),
        onRow: (row) => {
          const found = keptEvent(scope, row);
          if (found === null) return;
          const { event } = found;
          if (eventSession.has(event.id)) return;
          eventSession.set(event.id, event.sessionId);
          const first = firstVoteDate.get(event.sessionId);
          if (first === undefined || event.voteDate < first) {
            firstVoteDate.set(event.sessionId, event.voteDate);
          }
          spool.add(event.sessionId, [
            'e',
            event.id,
            event.orgId,
            event.bodyKey,
            event.sessionId,
            event.motionText,
            event.motionClassification,
            event.voteDate,
            event.result,
            event.billId,
            event.startDateRaw ?? null,
            event.identifier ?? null,
            event.dedupeKey ?? null,
          ]);
          if (event.billId !== null) {
            const sessions = billSessions.get(event.billId) ?? new Set<string>();
            sessions.add(event.sessionId);
            billSessions.set(event.billId, sessions);
          }
        },
      },
      opencivicdata_votecount: {
        keep: (row) => eventSession.has(row['vote_event_id'] ?? ''),
        onRow: (row) => {
          const eventId = row['vote_event_id'] ?? '';
          const sessionId = eventSession.get(eventId);
          const value = countValue(row);
          if (sessionId === undefined || value === null) return;
          spool.add(sessionId, ['c', eventId, row['option'] ?? '', value]);
        },
      },
      opencivicdata_personvote: {
        keep: (row) => eventSession.has(row['vote_event_id'] ?? ''),
        onRow: (row) => {
          const eventId = row['vote_event_id'] ?? '';
          const sessionId = eventSession.get(eventId);
          if (sessionId === undefined) return;
          const voterId = row['voter_id'] === '' ? null : (row['voter_id'] ?? null);
          if (voterId !== null) voterIds.add(voterId);
          spool.add(sessionId, [
            'v',
            eventId,
            row['option'] ?? '',
            voterId,
            isArtefactRow(voterId, row['voter_name'] ?? null),
          ]);
        },
      },
      opencivicdata_person: {
        keep: (row) => voterIds.has(row['id'] ?? ''),
        onRow: (row) => {
          personIds.add(row['id'] ?? '');
        },
      },
      opencivicdata_votesource: {
        keep: (row) => eventSession.has(row['vote_event_id'] ?? ''),
        onRow: (row) => {
          const eventId = row['vote_event_id'] ?? '';
          const sessionId = eventSession.get(eventId);
          const url = urlOf(row);
          if (sessionId === undefined || url === null) return;
          spool.add(sessionId, ['s', eventId, url]);
        },
      },
      opencivicdata_bill: {
        keep: (row) => billSessions.has(row['id'] ?? ''),
        onRow: (row) => {
          const bill = billOf(row);
          if (keptBills.has(bill.id)) return;
          keptBills.add(bill.id);
          toBillSessions(bill.id, [
            'b',
            bill.id,
            bill.identifier,
            bill.title,
            bill.classification,
            bill.subject,
            bill.sessionId,
            bill.fromOrgId,
            bill.latestActionDescription ?? null,
            bill.latestActionDate ?? null,
            bill.latestPassageDate ?? null,
          ]);
        },
      },
      opencivicdata_billabstract: {
        keep: (row) => keptBills.has(row['bill_id'] ?? ''),
        onRow: (row) => {
          const billId = row['bill_id'] ?? '';
          toBillSessions(billId, ['ba', billId, row['id'] ?? '', row['abstract'] ?? '']);
        },
      },
      opencivicdata_billversion: {
        keep: (row) => keptBills.has(row['bill_id'] ?? ''),
        onRow: (row) => {
          const billId = row['bill_id'] ?? '';
          toBillSessions(billId, ['bv', billId, row['date'] ?? null, row['note'] ?? null]);
        },
      },
      opencivicdata_billsponsorship: {
        keep: (row) => keptBills.has(row['bill_id'] ?? ''),
        onRow: (row) => {
          const billId = row['bill_id'] ?? '';
          const sponsor = sponsorOf(row);
          toBillSessions(billId, ['bp', billId, sponsor.primary, sponsor.personId]);
        },
      },
      opencivicdata_billsource: {
        keep: (row) => keptBills.has(row['bill_id'] ?? ''),
        onRow: (row) => {
          const billId = row['bill_id'] ?? '';
          const url = urlOf(row);
          if (url !== null) toBillSessions(billId, ['bs', billId, url]);
        },
      },
    };

    const reads = await readTables(tables, handlers, opts.log);
    spool.flush();
    countMissingJurisdictions(scope);
    eventSession.clear();
    billSessions.clear();
    keptBills.clear();
    voterIds.clear();

    const shared: SessionShared = {
      partyOrgs: scope.partyOrgs,
      memberships: scope.memberships,
      personIds,
    };
    const held = new Held(opts.onHeld);
    const states = new Map<string, StateSessions>();
    for (const input of inputs) {
      const state = scope.states.get(input.state);
      if (state === undefined || states.has(input.state)) continue;
      const from = earliestWindow(scope, input);
      const ordered = [...state.sessions.keys()]
        .map((id) => scope.sessionInfo.get(id))
        .filter((session): session is DumpSession => session !== undefined)
        .filter(
          (session) =>
            spool.file(session.id) !== undefined ||
            session.endDate === null ||
            session.endDate >= from,
        )
        .sort((a, b) =>
          compareKeys(
            sessionSortKey(a, firstVoteDate.get(a.id) ?? null),
            sessionSortKey(b, firstVoteDate.get(b.id) ?? null),
          ),
        );
      const bySession = new Map<string, MutableTally>();
      const byYear = new Map<number, { voteEvents: number; memberVotes: number }>();
      let order = 0;
      for (const session of ordered) {
        bySession.set(session.id, emptyTally());
        const file = spool.file(session.id);
        if (file === undefined) continue;
        const extract = await readSpooled(file.path, state, session, order, held);
        rehomeKentuckyEvents(state.state, extract.events, state.chambers, state.counts);
        for (const event of extract.events) addEvent(bySession, byYear, event, extract.bills);
        opts.log.info('records.openstates_session', {
          state: input.state,
          session: session.identifier,
          rows: file.rows,
        });
        try {
          await onSession(extract, shared);
        } finally {
          held.release();
          await rm(file.path, { force: true });
        }
        order += 1;
      }
      states.set(input.state, {
        state: input.state,
        sessions: state.sessions,
        chambers: state.chambers,
        counts: state.counts,
        tallies: finishTallies(
          bySession,
          (id) =>
            scope.sessionInfo.get(id) ?? { id, identifier: '', startDate: null, endDate: null },
          byYear,
        ),
      });
    }
    return { ...shared, states, tables: reads };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * `opencivicdata_searchablebill` streamed once: the `raw_text` of each bill of `billIds` whose
 * row is not an error, the first such row of a bill; every other row is dropped as it passes.
 * Each text is handed to `digest` as it is read and only the digest is kept, so no bill's whole
 * text is held past its row.
 */
export async function readSelectedTexts<T>(
  tables: DumpTables,
  billIds: ReadonlySet<string>,
  digest: (billId: string, text: string) => T,
  log: Logger,
): Promise<{ texts: ReadonlyMap<string, T>; read: TableRead | null }> {
  const texts = new Map<string, T>();
  if (billIds.size === 0) {
    return { texts, read: null };
  }
  const read = await tables.read(
    'opencivicdata_searchablebill',
    (row) => billIds.has(row['bill_id'] ?? '') && !isTrue(row['is_error'] ?? null),
    (row) => {
      const id = row['bill_id'] ?? '';
      const text = row['raw_text'] ?? '';
      if (!texts.has(id) && text !== '') texts.set(id, digest(id, text));
    },
  );
  log.info('records.openstates_table', {
    table: 'opencivicdata_searchablebill',
    rows: read.rows,
    bytes: read.bytes,
  });
  return { texts, read };
}

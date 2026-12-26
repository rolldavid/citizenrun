import {
  FALLBACK_TIME_ZONE,
  civicId,
  decideFilingMatch,
  localDateTimeIn,
} from '@citizenrun/shared';
import type {
  CandidacyStatus,
  JobPayload,
  LinearModelFile,
  Logger,
  NicknamePairs,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { applyFilingDecision, FilingDecisionError } from './apply-filing-decision.ts';
import { chunk, ID_CHUNK } from './chunk.ts';
import {
  attachFiling,
  insertAliases,
  insertFilingPerson,
  personAfterMoves,
  reviveNamed,
  ownPersonKeptOut,
} from './match-candidacy.ts';
import type { NamedPerson } from './match-candidacy.ts';
import { changeRecorderFor } from './match-changes.ts';
import type { ChangeRecorder } from './match-changes.ts';
import { readActiveMatcher } from './match-model.ts';
import type { ActiveMatcher } from './match-model.ts';
import { resolveElection, resolveOffice } from './match-office.ts';
import type { OfficeResolution } from './match-office.ts';
import { filingName, loadNicknamePairs, poolCandidates } from './match-person.ts';
import { readStagedFilings } from './match-staged.ts';
import type { FilingSourceEntry, StagedFiling } from './match-staged.ts';
import { candidacyStatusFromFilings } from './match-status.ts';
import { closeFromResults } from './results-close.ts';
import { applyTakedowns } from './takedown.ts';
import { electionStandsSql } from '../sql/ended-government.ts';

// PIPE-filing-match with J-filings.match's specifics (D-493): the bundle's filings become
// candidacies, filings, unmatched rows and aliases, one transaction per state, every write recorded
// in bundle_changes. The core takes no lock and sends no alert: the job does both. It enqueues no
// scoring job (D-493).

export type MatchOptions = {
  readonly approved: boolean;
  readonly now: Date;
  readonly enqueue: Enqueue;
  /** Where the core's warnings go: counts and enum values only. */
  readonly log?: Logger;
};
export type MatchCounts = {
  known: number;
  matched: number;
  created: number;
  queued: number;
  gone: number;
  results_closed: number;
  /**
   * Filings that became nothing: a takedown keeps the candidacy or its person down, or a stored
   * decision (counted in `known` too) could not be applied again.
   */
  skipped: number;
};
export type MatchResult = {
  readonly status: 'matched' | 'held';
  readonly holds: readonly string[];
  readonly failedGates: readonly string[];
  readonly match: MatchCounts;
  /** The filing matcher the run found: anything but active leaves D-291's rules (L-matcher-model). */
  readonly matcher: {
    readonly status: 'none' | 'active' | 'unusable';
    readonly version: string | null;
    readonly reason: 'model_missing' | 'bad_model' | null;
  };
};

const DATE_ZONE = 'Pacific/Pago_Pago'; // T-candidacy_filings
const ACTIVE_STATUSES: readonly CandidacyStatus[] = [
  'committee_registered',
  'filed',
  'qualified',
  'on_ballot',
  'advanced',
];
const WITHDRAWN_SHARE_MAX = 0.02; // D-328
const WITHDRAWN_ROWS_MAX = 10; // D-328
/** A list that lacks more than one in SHRUNK_PART of a source's filings, and at least SHRUNK_ROWS_MIN, has shrunk. */
const SHRUNK_PART = 2; // D-1140
const SHRUNK_ROWS_MIN = 3; // D-1140
/** The least time between the two reads that withdraw a filing, beside their two days. */
const MISS_HOURS_MIN = 12; // D-1140
/** The hold of a shrunken list: `missing_filings:<source>:<ST>`. */
const SHRUNK_HOLD = 'missing_filings';
/** A list held once holds no other edition for this long, so one alert tells of it. */
const HOLD_QUIET_DAYS = 7; // D-1140
/** How long the approval of a held list waits for the next edition that has its source. */
const APPROVAL_DAYS = 2; // D-1140
const RECENT_DAYS = 7; // PIPE-loader-hold-revert
const NEW_CANDIDACY_RATIO = 3; // PIPE-loader-hold-revert
/** The new candidacies a state may have in a day: a quiet one's first are no sign of a bad list (D-1135). */
const NEW_CANDIDACIES_FLOOR = 25;
const NOTICE_DELAY_SECONDS = 1800; // J-filings.match

type RunContext = {
  readonly bundleId: string;
  readonly now: Date;
  readonly today: string;
  readonly approved: boolean;
  readonly enqueue: Enqueue;
  readonly log: Logger | undefined;
  readonly pairs: NicknamePairs;
  readonly matcher: LinearModelFile | null;
  /** The holds of shrunken lists (SHRUNK_HOLD) an admin has approved. */
  readonly approvedLists: ReadonlySet<string>;
};

type StateCounts = Omit<MatchCounts, 'results_closed'>;

/** Ends a state's transaction without keeping anything of it. */
class StateRollback extends Error {
  override readonly name = 'StateRollback';
  readonly outcome: 'withdrawal' | 'hold';

  constructor(outcome: 'withdrawal' | 'hold') {
    super(outcome);
    this.outcome = outcome;
  }
}

/** `changed` is false for a filing the bundle's row says nothing about (updateKnownFilings). */
type KnownFiling = { filing_key: string; candidacy_id: string; changed: boolean };
type KnownUnmatched = {
  id: string;
  filing_key: string;
  resolution: string | null;
  resolved: boolean;
  person_id: string | null;
  office_id: string | null;
};

// The staged filings rows of one state, as SQL over staging (no key list is passed).
function stagedOfState(bundleId: string, state: string): ReturnType<typeof sql> {
  return sql`select s.source_key, s.data from staging.bundle_rows s
             where s.bundle_id = ${bundleId}::uuid and s.file = 'filings'
               and s.data ->> 'state' = ${state}`;
}

async function suppressedKeys(tx: Tx, ctx: RunContext, state: string): Promise<Set<string>> {
  // index: bundle_rows_key; suppressions_target_key
  const rows = await tx.execute<{ key: string }>(
    sql`select x.target_key as key from suppressions x
        where x.target_table = 'candidacies' and x.field = '*'
          and x.target_key in (select st.source_key from (${stagedOfState(ctx.bundleId, state)}) st)`,
    'objects',
  );
  return new Set(rows.map((r) => r.key));
}

/** Whether filing `f` is remembered as missed: a filing seen since then is not, whichever code saw it. */
const MISSED = sql`(f.missed_at is not null and f.missed_at > f.last_seen_at)`;

/**
 * A list that was read in full, at `at`: its rows are proof of what they have and of what they lack.
 * Those of any other source of the bundle (`snapshot: 'none'`, no time, or other rows than its entry
 * counts) can be of an earlier edition, so they show neither.
 */
type FullRead = { readonly source: string; readonly at: string };

function fullReadsOf(
  rows: readonly StagedFiling[],
  entries: readonly FilingSourceEntry[],
): { reads: FullRead[]; differing: string[] } {
  const staged = new Map<string, number>();
  for (const row of rows) {
    staged.set(row.source, (staged.get(row.source) ?? 0) + 1);
  }
  const reads: FullRead[] = [];
  const differing: string[] = [];
  for (const entry of entries) {
    if (entry.fetched_at === null) {
      continue;
    }
    if ((staged.get(entry.source) ?? 0) === entry.rows) {
      reads.push({ source: entry.source, at: entry.fetched_at });
    } else {
      differing.push(entry.source);
    }
  }
  return { reads, differing };
}

// Rule 1 for every known key of the state at once: status, source_url and last_seen_at (the time of
// the read, never that of its load) updated, gone_at and missed_at cleared, each recorded with the old
// values. Suppressed keys are left alone, and so are a filing of a source that was not read in full and
// one that a later read of its source than this bundle's already lacked: neither brings it back. A row of
// a source not read in full only takes off, with a printed withdrawal or disqualification.
async function updateKnownFilings(
  tx: Tx,
  ctx: RunContext,
  state: string,
  reads: readonly FullRead[],
): Promise<readonly KnownFiling[]> {
  const b = sql`${ctx.bundleId}::uuid`;
  const now = sql`${ctx.now.toISOString()}::timestamptz`;
  // index: bundle_rows_key; candidacy_filings_pkey; suppressions_target_key
  return tx.execute<KnownFiling>(
    sql`with reads as materialized (
          select r.source, least(r.at, ${now}) as at
          from unnest(${sql.param(reads.map((read) => read.source))}::text[],
                      ${sql.param(reads.map((read) => read.at))}::timestamptz[]) as r(source, at)
        ), prev as (
          select distinct on (f.filing_key)
                 f.filing_key, f.candidacy_id, f.status, f.source_url, f.last_seen_at, f.gone_at,
                 f.missed_at, s.data -> 'raw' as raw,
                 reads.at,
                 reads.at is not null and not (${MISSED} and reads.at < f.missed_at) as seen,
                 reads.at is null and f.status <> s.data -> 'raw' ->> 'status'
                   and s.data -> 'raw' ->> 'status' in ('withdrawn', 'disqualified') as off
          from staging.bundle_rows s
          join candidacy_filings f on f.filing_key = s.source_key
          left join reads on reads.source = f.source
          where s.bundle_id = ${b} and s.file = 'filings' and s.data ->> 'state' = ${state}
            and not exists (select 1 from suppressions x
                            where x.target_table = 'candidacies' and x.target_key = f.filing_key
                              and x.field = '*')
          order by f.filing_key, s.line
        ), upd as (
          update candidacy_filings f
             set status = prev.raw ->> 'status', source_url = prev.raw ->> 'source_url',
                 last_seen_at = greatest(f.last_seen_at, prev.at),
                 gone_at = case when prev.seen then null else f.gone_at end,
                 missed_at = case when prev.seen then null else f.missed_at end
            from prev
           where f.filing_key = prev.filing_key and (prev.seen or prev.off)
          returning f.filing_key
        ), changes as (
          insert into bundle_changes (bundle_id, table_name, row_key, op, before)
          select ${b}, 'candidacy_filings', jsonb_build_object('filing_key', prev.filing_key),
                 'update',
                 jsonb_build_object('status', prev.status, 'source_url', prev.source_url,
                                    'last_seen_at', prev.last_seen_at, 'gone_at', prev.gone_at,
                                    'missed_at', prev.missed_at)
          from prev
          where prev.seen or prev.off
          returning 1
        )
        select prev.filing_key, prev.candidacy_id::text as candidacy_id,
               prev.seen or prev.off as changed
        from prev
        order by prev.filing_key`,
    'objects',
  );
}

async function knownUnmatched(
  tx: Tx,
  ctx: RunContext,
  state: string,
): Promise<Map<string, KnownUnmatched>> {
  // index: bundle_rows_key; unmatched_filings_filing_key_key
  const rows = await tx.execute<KnownUnmatched>(
    sql`select u.id, u.filing_key, u.resolution, u.resolved_at is not null as resolved,
               u.person_id, u.office_id
        from unmatched_filings u
        where u.filing_key in (select st.source_key from (${stagedOfState(ctx.bundleId, state)}) st)`,
    'objects',
  );
  return new Map(rows.map((r) => [r.filing_key, r]));
}

async function insertUnmatched(
  tx: Tx,
  row: StagedFiling,
  reason: string,
  suggested: unknown,
  record: ChangeRecorder,
): Promise<boolean> {
  const id = civicId('unmatched_filings', row.filing_key);
  const suggestedJson = suggested === null ? null : JSON.stringify(suggested);
  // index: unmatched_filings_filing_key_key
  const inserted = await tx.execute<{ id: string }>(
    sql`insert into unmatched_filings (id, filing_key, kind, source, state, raw, reason, suggested)
        values (${id}::uuid, ${row.filing_key}, 'filing', ${row.source}, ${row.state},
                ${JSON.stringify(row.raw)}::jsonb, ${reason}, ${suggestedJson}::jsonb)
        on conflict (filing_key) do nothing
        returning id`,
    'objects',
  );
  if (inserted.length === 0) {
    return false;
  }
  await record({ table: 'unmatched_filings', rowKey: { id }, op: 'insert', before: null });
  return true;
}

type StateWork = {
  counts: StateCounts;
  touched: Set<string>;
  /** Candidacies this transaction inserted, by rule 3 or a re-applied decision. */
  created: Set<string>;
  /** Of `created`, those rule 3 inserted: the hold counts these. */
  createdByMatch: number;
  /** Candidacies whose filing left with a shrunken list an admin approved. */
  approved: Set<string>;
  /** When each list that was read in full was read. */
  readAt: ReadonlyMap<string, Date>;
};

type Caches = {
  offices: Map<string, OfficeResolution>;
  elections: Map<string, { electionId: string } | { reason: 'no_election' }>;
};

async function officeFor(
  tx: Tx,
  row: StagedFiling,
  today: string,
  caches: Caches,
): Promise<OfficeResolution> {
  const key = JSON.stringify([
    row.state,
    row.office_hint,
    row.raw.jurisdiction_text,
    row.raw.office_text,
    row.raw.district_text,
    row.raw.election_date,
    row.election_kind,
  ]);
  let found = caches.offices.get(key);
  if (found === undefined) {
    found = await resolveOffice(tx, row, today);
    caches.offices.set(key, found);
  }
  return found;
}

async function electionFor(
  tx: Tx,
  officeId: string,
  row: StagedFiling,
  caches: Caches,
): Promise<{ electionId: string } | { reason: 'no_election' }> {
  const key = JSON.stringify([officeId, row.raw.election_date, row.election_kind, row.raw.party]);
  let found = caches.elections.get(key);
  if (found === undefined) {
    found = await resolveElection(tx, officeId, row);
    caches.elections.set(key, found);
  }
  return found;
}

// Rule 1's second half: a key in unmatched_filings. Open or rejected: skipped; matched or created:
// the stored decision re-applied once, keeping the admin's fields.
async function reapply(
  tx: Tx,
  ctx: RunContext,
  row: StagedFiling,
  known: KnownUnmatched,
  work: StateWork,
  record: ChangeRecorder,
  caches: Caches,
): Promise<void> {
  work.counts.known += 1;
  if (!known.resolved || (known.resolution !== 'matched' && known.resolution !== 'created')) {
    return;
  }
  if (known.person_id === null || known.office_id === null) {
    work.counts.skipped += 1;
    return;
  }
  const election = await electionFor(tx, known.office_id, row, caches);
  if (!('electionId' in election)) {
    work.counts.skipped += 1;
    ctx.log?.info('filing.reapply_no_election', { state: row.state });
    return;
  }
  // Last, so that nobody comes back for a filing that then becomes nothing.
  const { id: personId } = await personAfterMoves(tx, known.person_id, row.filing_key, record);
  if (personId === null) {
    work.counts.skipped += 1;
    ctx.log?.info('filing.reapply_no_person', { state: row.state });
    return;
  }
  try {
    const applied = await applyFilingDecision(tx, {
      unmatchedId: known.id,
      decision: {
        action: 'match',
        officeId: known.office_id,
        electionId: election.electionId,
        personId,
      },
      decidedBy: null,
      features: null,
      now: ctx.now,
      recordChange: record,
    });
    if (applied.candidacyId !== null) {
      work.touched.add(applied.candidacyId);
      if (applied.candidacyCreated) {
        work.created.add(applied.candidacyId);
      }
    }
  } catch (error) {
    if (error instanceof FilingDecisionError) {
      work.counts.skipped += 1;
      ctx.log?.info('filing.reapply_refused', { state: row.state, reason: error.code });
      return;
    }
    throw error;
  }
}

// Rule 2 or 3 and the aliases for a filing resolved to a person.
async function attach(
  tx: Tx,
  ctx: RunContext,
  row: StagedFiling,
  personId: string,
  electionId: string,
  confidence: number | null,
  nickname: string | null,
  work: StateWork,
  record: ChangeRecorder,
): Promise<void> {
  const attached = await attachFiling(tx, {
    filing: { filingKey: row.filing_key, source: row.source, raw: row.raw },
    personId,
    electionId,
    matchConfidence: confidence,
    seenAt: work.readAt.get(row.source) ?? ctx.now,
    today: ctx.today,
    record,
    ...(ctx.log === undefined ? {} : { log: ctx.log }),
  });
  work.touched.add(attached.candidacyId);
  if (attached.created) {
    work.created.add(attached.candidacyId);
    work.createdByMatch += 1;
    work.counts.created += 1;
  } else {
    work.counts.matched += 1;
  }
  const aliases = [row.raw.name];
  if (nickname !== null && row.raw.last_name !== null) {
    aliases.push(`${nickname} ${row.raw.last_name}`);
  }
  await insertAliases(tx, personId, aliases, record);
}

// Rules 2 and 3 for a key seen for the first time: office, election, person, candidacy.
async function matchNewKey(
  tx: Tx,
  ctx: RunContext,
  row: StagedFiling,
  work: StateWork,
  record: ChangeRecorder,
  caches: Caches,
): Promise<void> {
  const office = await officeFor(tx, row, ctx.today, caches);
  if (!('officeId' in office)) {
    if (await insertUnmatched(tx, row, office.reason, null, record)) {
      work.counts.queued += 1;
    }
    return;
  }
  const election = await electionFor(tx, office.officeId, row, caches);
  if (!('electionId' in election)) {
    if (await insertUnmatched(tx, row, election.reason, null, record)) {
      work.counts.queued += 1;
    }
    return;
  }
  // A filing of someone a takedown keeps out is nothing, whoever else has the name.
  const keptOut = await ownPersonKeptOut(tx, row.filing_key);
  if (keptOut === 'out') {
    work.counts.skipped += 1;
    return;
  }
  const name = await filingName(tx, row);
  if (keptOut === 'moved') {
    const own = civicId('people', `filing:${row.filing_key}`);
    const named = await personAfterMoves(tx, own, row.filing_key, record);
    if (named.id !== null) {
      await attach(tx, ctx, row, named.id, election.electionId, null, name.nickname, work, record);
    } else if (await insertUnmatched(tx, row, 'person_retired', null, record)) {
      work.counts.queued += 1;
    }
    return;
  }
  const candidates = await poolCandidates(tx, {
    officeId: office.officeId,
    name,
    pairs: ctx.pairs,
    filingKey: row.filing_key,
  });
  const decision = decideFilingMatch(candidates, ctx.matcher);
  if (decision.decision === 'queue') {
    const suggested = decision.suggested.map((s) => ({
      person_id: s.personId,
      office_id: office.officeId,
      election_id: election.electionId,
      score: s.score,
      reasons: s.reasons,
    }));
    if (await insertUnmatched(tx, row, 'queue', suggested, record)) {
      work.counts.queued += 1;
    }
    return;
  }
  let named: NamedPerson;
  if (decision.decision === 'match') {
    named = await personAfterMoves(tx, decision.personId, row.filing_key, record);
  } else {
    named = await insertFilingPerson(tx, {
      filingKey: row.filing_key,
      name: row.raw.name,
      first: row.raw.first_name,
      middle: row.raw.middle_name,
      last: row.raw.last_name,
      suffix: row.raw.suffix,
      party: row.raw.party,
      createdBy: 'filing',
      record,
      ...(ctx.log === undefined ? {} : { log: ctx.log }),
    });
  }
  if (named.id === null) {
    if (named.why === 'takedown' && decision.decision === 'match') {
      // The filing is not one of theirs, so it may be of someone else with the name: an admin says.
      const suggested = [
        {
          person_id: decision.personId,
          office_id: office.officeId,
          election_id: election.electionId,
          score: decision.confidence,
          reasons: ['name_similar_in_jurisdiction'],
        },
      ];
      if (await insertUnmatched(tx, row, 'queue', suggested, record)) {
        work.counts.queued += 1;
      }
    } else if (named.why === 'takedown') {
      work.counts.skipped += 1;
    } else if (await insertUnmatched(tx, row, 'person_retired', null, record)) {
      // Why the person is retired is not known, so an admin decides.
      work.counts.queued += 1;
    }
    return;
  }
  await attach(
    tx,
    ctx,
    row,
    named.id,
    election.electionId,
    decision.decision === 'match' ? decision.confidence : null,
    name.nickname,
    work,
    record,
  );
}

/** The name of the hold of a shrunken list. */
function shrunkHold(source: string, state: string): string {
  return `${SHRUNK_HOLD}:${source}:${state}`;
}

/** What one full read of a source says about the filings it lacks. */
type ReadOfSource = {
  /** Filings of elections to come the source had, without those already gone. */
  known: number;
  /** Those of them the read lacks. */
  missing: number;
};

async function readOfSource(
  tx: Tx,
  ctx: RunContext,
  state: string,
  source: string,
): Promise<ReadOfSource> {
  const b = sql`${ctx.bundleId}::uuid`;
  // index: candidacy_filings_source; bundle_rows_key
  const [row] = await tx.execute<ReadOfSource>(
    sql`select count(*)::int as known,
               count(*) filter (where not exists (
                 select 1 from staging.bundle_rows s
                 where s.bundle_id = ${b} and s.file = 'filings' and s.source_key = f.filing_key))::int
                 as missing
        from candidacy_filings f
        join candidacies c on c.id = f.candidacy_id
        join elections e on e.id = c.election_id
        where f.source = ${source} and f.gone_at is null and starts_with(f.filing_key, ${`${state}|`})
          and e.election_date >= ${ctx.today}::date`,
    'objects',
  );
  return row ?? { known: 0, missing: 0 };
}

// Rule 4 for one list that was read in full. A filing of an election today or later that the read lacks
// is only remembered as missed (missed_at, the time of the read); it gets gone_at when a second full
// read, of a later day of DATE_ZONE and at least MISS_HOURS_MIN later, lacks it too (D-1140). So two
// editions with one read, or with two reads of one day, count once, and a filing seen in between starts
// again. A read that is not later than the last sight of a filing says nothing about it. A filing that
// may be the one a new row of the same list corrects, which an admin is asked, is not gone before the
// answer. Every write is recorded. A held election's filings are never marked gone (D-328). A list that
// has shrunk counts for nothing until an admin approves it; then what it lacks is gone at once. False
// when it waits for that.
async function markGone(
  tx: Tx,
  ctx: RunContext,
  state: string,
  { source, at }: FullRead,
  work: StateWork,
): Promise<boolean> {
  const found = await readOfSource(tx, ctx, state, source);
  if (found.missing === 0) {
    return true;
  }
  const shrunk = found.missing >= SHRUNK_ROWS_MIN && found.missing * SHRUNK_PART > found.known;
  const atOnce = shrunk && ctx.approvedLists.has(shrunkHold(source, state));
  if (shrunk) {
    ctx.log?.warn('filings.list_shrunk', { state, source, ...found, approved: atOnce });
    if (!atOnce) {
      return false;
    }
  }
  const b = sql`${ctx.bundleId}::uuid`;
  const now = sql`${ctx.now.toISOString()}::timestamptz`;
  // A clock ahead of this one never dates a read later than its load.
  const read = sql`least(${at}::timestamptz, ${now})`;
  const dayOf = (time: SQL): SQL => sql`(${time} at time zone ${DATE_ZONE})::date`;
  const second = sql`(${MISSED} and ${dayOf(sql`f.missed_at`)} < ${dayOf(read)}
                      and ${read} - f.missed_at >= make_interval(hours => ${MISS_HOURS_MIN}::int))`;
  // index: candidacy_filings_source; bundle_rows_key; unmatched_filings_filing_key_key
  const written = await tx.execute<{ candidacy_id: string; gone: boolean }>(
    sql`with lacking as materialized (
          select f.filing_key, f.status, f.source_url, f.last_seen_at, f.missed_at, ${MISSED} as missed,
                 (${atOnce}::boolean or ${second}) and not exists (
                   select 1 from staging.bundle_rows s
                   join unmatched_filings u on u.filing_key = s.source_key
                   where s.bundle_id = ${b} and s.file = 'filings' and u.source = f.source
                     and u.resolved_at is null and u.reason = 'queue'
                     and u.suggested @> jsonb_build_array(jsonb_build_object(
                           'person_id', c.person_id, 'election_id', c.election_id))) as due
            from candidacy_filings f
            join candidacies c on c.id = f.candidacy_id
            join elections e on e.id = c.election_id
           where f.source = ${source} and f.gone_at is null
             and starts_with(f.filing_key, ${`${state}|`})
             and e.election_date >= ${ctx.today}::date
             and f.last_seen_at < ${read}
             and not exists (select 1 from staging.bundle_rows s
                             where s.bundle_id = ${b} and s.file = 'filings'
                               and s.source_key = f.filing_key)
        ), upd as (
          update candidacy_filings f
             set missed_at = case when l.missed then f.missed_at else ${read} end,
                 gone_at = case when l.due then ${now} end
            from lacking l
           where f.filing_key = l.filing_key and (l.due or not l.missed)
          returning f.filing_key, f.candidacy_id, f.gone_at is not null as gone
        ), changes as (
          insert into bundle_changes (bundle_id, table_name, row_key, op, before)
          select ${b}, 'candidacy_filings', jsonb_build_object('filing_key', l.filing_key),
                 'update',
                 jsonb_build_object('status', l.status, 'source_url', l.source_url,
                                    'last_seen_at', l.last_seen_at, 'gone_at', null,
                                    'missed_at', l.missed_at)
          from upd join lacking l on l.filing_key = upd.filing_key
          returning 1
        )
        select upd.candidacy_id::text as candidacy_id, upd.gone from upd`,
    'objects',
  );
  if (atOnce) {
    const spent = JSON.stringify({ [shrunkHold(source, state)]: ctx.now.toISOString() });
    // index: data_bundles_pkey
    await tx.execute(
      sql`update data_bundles
          set stats = coalesce(stats, '{}'::jsonb) || jsonb_build_object('lists_accepted',
                coalesce(stats -> 'lists_accepted', '{}'::jsonb) || ${spent}::jsonb)
          where id = ${b}`,
    );
  }
  // One missed for the first time changes no status, so its candidacy is not touched.
  const gone = written.filter((row) => row.gone);
  for (const g of gone) {
    work.touched.add(g.candidacy_id);
    if (atOnce) {
      work.approved.add(g.candidacy_id);
    }
  }
  work.counts.gone += gone.length;
  if (written.length > 0) {
    ctx.log?.info('filings.missing', {
      state,
      source,
      missed: written.length - gone.length,
      gone: gone.length,
    });
  }
  return true;
}

type StatusChange = { id: string; from: CandidacyStatus; to: CandidacyStatus };

// Rule 5 for every touched candidacy: the status from its filings, appended to its history when
// it changed, each change recorded.
async function recomputeStatuses(
  tx: Tx,
  ctx: RunContext,
  touched: ReadonlySet<string>,
  record: ChangeRecorder,
): Promise<{ changes: readonly StatusChange[]; finalStatus: Map<string, CandidacyStatus> }> {
  const changes: StatusChange[] = [];
  const finalStatus = new Map<string, CandidacyStatus>();
  for (const ids of chunk([...touched].sort(), ID_CHUNK)) {
    const param = sql`${sql.param(ids)}::uuid[]`;
    // index: candidacies_pkey
    const candidacies = await tx.execute<{
      id: string;
      status: CandidacyStatus;
      status_history: unknown;
      source_url: string | null;
    }>(
      sql`select id::text as id, status, status_history, source_url from candidacies
          where id = any(${param}) order by id for update`,
      'objects',
    );
    // index: candidacy_filings_candidacy
    const filings = await tx.execute<{
      candidacy_id: string;
      status: CandidacyStatus;
      gone: boolean;
      source_url: string | null;
    }>(
      sql`select candidacy_id::text as candidacy_id, status, gone_at is not null as gone, source_url
          from candidacy_filings where candidacy_id = any(${param})
          order by last_seen_at desc, filing_key`,
      'objects',
    );
    const byCandidacy = new Map<string, typeof filings>();
    for (const f of filings) {
      const list = byCandidacy.get(f.candidacy_id) ?? [];
      list.push(f);
      byCandidacy.set(f.candidacy_id, list);
    }
    for (const c of candidacies) {
      const own = byCandidacy.get(c.id) ?? [];
      const next = candidacyStatusFromFilings(
        c.status,
        own.map((f) => ({ status: f.status, goneAt: f.gone ? ctx.now : null })),
      );
      finalStatus.set(c.id, next);
      if (next === c.status) {
        continue;
      }
      // The source of the change: a present filing that states it, else the latest filing.
      const source =
        own.find((f) => !f.gone && f.status === next)?.source_url ??
        own[0]?.source_url ??
        c.source_url;
      const entry = { status: next, on: ctx.today, source_url: source };
      await tx.execute(
        sql`update candidacies
            set status = ${next}, status_history = status_history || ${JSON.stringify([entry])}::jsonb
            where id = ${c.id}::uuid`,
      );
      await record({
        table: 'candidacies',
        rowKey: { id: c.id },
        op: 'update',
        before: { status: c.status, status_history: c.status_history },
      });
      changes.push({ id: c.id, from: c.status, to: next });
    }
  }
  return { changes, finalStatus };
}

type StateBaseline = {
  readonly active: number;
  /** Candidacies created in the 7 days before today. */
  readonly recent: number;
  /** Those the editions of today created since the day's last match an admin approved. */
  readonly today: number;
  readonly openWindows: number;
};

const NO_BASELINE: StateBaseline = { active: 0, recent: 0, today: 0, openWindows: 0 };

// Each state's counts before any write: active candidacies, those created in the 7 days before today
// and today itself, and the elections with a filing window open today. Today begins at the midnight
// of DATE_ZONE and starts again with each match an admin approved, whose own candidacies are left out;
// a candidacy an admin made, which no edition records, is not counted in it. One
// statement for every state: a state's own transaction is the only one that changes its counts, and
// one read per state would walk every office, election and track of the state each time.
async function stateBaselines(
  db: Db,
  ctx: RunContext,
  states: readonly string[],
): Promise<ReadonlyMap<string, StateBaseline>> {
  if (states.length === 0) {
    return new Map();
  }
  const list = sql`${sql.param([...states])}::text[]`;
  const active = sql`c.status = any(${sql.param([...ACTIVE_STATUSES])}::text[])`;
  const startOf = (days: number): SQL =>
    sql`((${ctx.today}::date - ${days}::int)::timestamp at time zone ${DATE_ZONE})`;
  const recent = sql`(c.created_at >= ${startOf(RECENT_DAYS)} and c.created_at < ${startOf(0)})`;
  const isToday = sql`(c.created_at >= greatest(${startOf(0)}, (select a.at from approved a))
                       and c.created_at < ${ctx.now.toISOString()}::timestamptz)`;
  // index: elections_pkey; offices_pkey; filing_tracks_closes; bundle_changes_bundle
  const rows = await db.execute<{
    state: string;
    active: number;
    recent: number;
    today: number;
    open_windows: number;
  }>(
    sql`with approved as materialized (
          select max((b.stats ->> 'matched_at')::timestamptz) as at
            from data_bundles b
           where b.kind in ('full', 'filings') and (b.stats ->> 'match_approved')::boolean
        ), made as materialized (
          select (x.row_key ->> 'id')::uuid as id
            from data_bundles b join bundle_changes x on x.bundle_id = b.id
           where b.kind in ('full', 'filings')
             and x.table_name = 'candidacies' and x.op = 'insert'
             and not coalesce((b.stats ->> 'match_approved')::boolean, false)
        ), held as (
          select o.state::text as state, count(*) filter (where ${active})::int as active,
                 count(*) filter (where ${recent})::int as recent,
                 count(*) filter (where ${isToday} and c.id in (select m.id from made m))::int as today
            from candidacies c
            join elections e on e.id = c.election_id
            join offices o on o.id = e.office_id
           where ${active} or ${recent} or ${isToday}
           group by o.state
        ), windows as (
          select o.state::text as state, count(*)::int as open_windows
            from (select distinct t.election_id from filing_tracks t
                   where t.opens_on <= ${ctx.today}::date and t.closes_on >= ${ctx.today}::date) t
            join elections e on e.id = t.election_id
            join offices o on o.id = e.office_id
           where e.retired_at is null
           group by o.state
        )
        select s.state, coalesce(h.active, 0) as active, coalesce(h.recent, 0) as recent,
               coalesce(h.today, 0) as today, coalesce(w.open_windows, 0) as open_windows
          from unnest(${list}) as s(state)
          left join held h on h.state = s.state
          left join windows w on w.state = s.state`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      row.state,
      { active: row.active, recent: row.recent, today: row.today, openWindows: row.open_windows },
    ]),
  );
}

/** Gives the planner statistics for what the states' transactions wrote; nothing else analyzes them. */
async function analyzeMatchedTables(db: Db): Promise<void> {
  await db.execute(
    sql`analyze candidacies, candidacy_filings, unmatched_filings, people, person_aliases`,
  );
}

// The statuses rule 5 may move a committee_registered candidacy to that J-notify.event tells as
// new_filing (D-945).
const FILED_STATUSES: readonly CandidacyStatus[] = ['filed', 'qualified', 'on_ballot', 'advanced'];

// The state's notices, inside the state's transaction (steps 5.7 and 5.8 as D-945 extends them):
// a new candidacy is told as new_candidacy, or as new_registration while it is only
// committee_registered; an existing candidacy that rule 5 moves from committee_registered to a
// filed status is told as new_candidacy, which its new_filing dedupe key keeps to one. Each sets
// its office's changed_at and waits 30 minutes. Returns the new_candidacy count.
async function enqueueNotices(
  tx: Tx,
  ctx: RunContext,
  created: ReadonlySet<string>,
  finalStatus: ReadonlyMap<string, CandidacyStatus>,
  changes: readonly StatusChange[],
): Promise<number> {
  const registered = new Set(
    [...created].filter((id) => finalStatus.get(id) === 'committee_registered'),
  );
  const filed = new Set([...created].filter((id) => !registered.has(id)));
  for (const change of changes) {
    if (
      !created.has(change.id) &&
      change.from === 'committee_registered' &&
      FILED_STATUSES.includes(change.to)
    ) {
      filed.add(change.id);
    }
  }
  // A historical backfill still creates dated candidacies. Only live contests through the
  // local election day can announce a filing or mark the office changed for a notice.
  const notify: string[] = [];
  for (const ids of chunk([...registered, ...filed].sort(), ID_CHUNK)) {
    // index: candidacies_pkey; elections_pkey; offices_pkey; jurisdictions_pkey
    const eligible = await tx.execute<{ id: string }>(
      sql`with current_filings as (
            select c.id, o.id as office_id
              from candidacies c
              join elections e on e.id = c.election_id
              join offices o on o.id = e.office_id
              join jurisdictions j on j.id = o.jurisdiction_id
             where c.id = any(${sql.param(ids)}::uuid[])
               and e.retired_at is null and o.retired_at is null and j.retired_at is null
               and ${electionStandsSql('e', 'j')}
               and e.election_date >= (${ctx.now.toISOString()}::timestamptz
                    at time zone coalesce(j.timezone, ${FALLBACK_TIME_ZONE}))::date
          ), changed as (
            update offices set changed_at = ${ctx.now.toISOString()}::timestamptz
             where id in (select office_id from current_filings)
             returning id
          )
          select f.id from current_filings f join changed o on o.id = f.office_id order by f.id`,
      'objects',
    );
    for (const row of eligible) notify.push(row.id);
  }
  for (const candidacyId of notify) {
    // The new_candidacy and new_registration members of J-notify.event's payload union.
    const event = {
      event: registered.has(candidacyId) ? 'new_registration' : 'new_candidacy',
      candidacyId,
      bundleId: ctx.bundleId,
    };
    await ctx.enqueue('notify.event', event as unknown as JobPayload<'notify.event'>, {
      tx,
      startAfter: NOTICE_DELAY_SECONDS,
    });
  }
  return notify.filter((id) => filed.has(id)).length;
}

async function matchState(
  tx: Tx,
  ctx: RunContext,
  state: string,
  rows: readonly StagedFiling[],
  fullSources: readonly FilingSourceEntry[],
  baseline: StateBaseline,
): Promise<{
  counts: StateCounts;
  notified: number;
  /** A list has other rows than its entry counts, and lacks some that are known. */
  differs: boolean;
  /** The lists that have shrunk and wait for an admin. */
  shrunk: readonly string[];
}> {
  const record = changeRecorderFor(tx, ctx.bundleId);
  const { reads, differing } = fullReadsOf(rows, fullSources);
  const caches: Caches = { offices: new Map(), elections: new Map() };
  const work: StateWork = {
    counts: { known: 0, matched: 0, created: 0, queued: 0, gone: 0, skipped: 0 },
    touched: new Set(),
    created: new Set(),
    createdByMatch: 0,
    approved: new Set(),
    readAt: new Map(
      reads.map(({ source, at }) => [
        source,
        new Date(Math.min(Date.parse(at), ctx.now.getTime())),
      ]),
    ),
  };
  const suppressed = await suppressedKeys(tx, ctx, state);
  const knownFilings = await updateKnownFilings(tx, ctx, state, reads);
  const knownKeys = new Set<string>();
  for (const k of knownFilings) {
    knownKeys.add(k.filing_key);
    if (k.changed) {
      work.touched.add(k.candidacy_id);
    }
  }
  for (const ids of chunk([...work.touched].sort(), ID_CHUNK)) {
    await reviveNamed(tx, ids, record);
  }
  work.counts.known += knownFilings.length;
  const unmatched = await knownUnmatched(tx, ctx, state);
  const seen = new Set<string>();
  const ordered = [...rows].sort((a, b) =>
    a.source === b.source
      ? a.filing_key < b.filing_key
        ? -1
        : a.filing_key > b.filing_key
          ? 1
          : 0
      : a.source < b.source
        ? -1
        : 1,
  );
  for (const row of ordered) {
    if (seen.has(row.filing_key)) {
      continue;
    }
    seen.add(row.filing_key);
    if (knownKeys.has(row.filing_key)) {
      continue;
    }
    if (suppressed.has(row.filing_key)) {
      work.counts.skipped += 1;
      continue;
    }
    const known = unmatched.get(row.filing_key);
    if (known !== undefined) {
      await reapply(tx, ctx, row, known, work, record, caches);
      continue;
    }
    await matchNewKey(tx, ctx, row, work, record, caches);
  }
  const shrunk: string[] = [];
  for (const read of reads) {
    if (!(await markGone(tx, ctx, state, read, work))) {
      shrunk.push(read.source);
    }
  }
  let differs = false;
  for (const source of differing) {
    const found = await readOfSource(tx, ctx, state, source);
    if (found.missing > 0) {
      ctx.log?.warn('filings.rows_differ', { state, source, ...found });
      differs = true;
    }
  }
  const { changes, finalStatus } = await recomputeStatuses(tx, ctx, work.touched, record);
  const withdrawn = changes.filter(
    (c) =>
      c.to === 'withdrawn' &&
      ACTIVE_STATUSES.includes(c.from) &&
      !work.created.has(c.id) &&
      !work.approved.has(c.id),
  ).length;
  if (withdrawn > WITHDRAWN_SHARE_MAX * baseline.active && withdrawn > WITHDRAWN_ROWS_MAX) {
    throw new StateRollback('withdrawal');
  }
  const ceiling = Math.max(
    (NEW_CANDIDACY_RATIO * baseline.recent) / RECENT_DAYS,
    baseline.openWindows,
    NEW_CANDIDACIES_FLOOR,
  );
  // The ceiling is that of a day, whichever of its terms it is, so many small runs share one.
  if (!ctx.approved && work.createdByMatch > 0 && baseline.today + work.createdByMatch > ceiling) {
    throw new StateRollback('hold');
  }
  const notified = await enqueueNotices(tx, ctx, work.created, finalStatus, changes);
  return { counts: work.counts, notified, differs, shrunk };
}

// The holds of shrunken lists that need no other: those an admin approved, which the next edition with
// the source applies, and those an edition of the last days was held for. An approval is the log's
// own row (E-ADM-04). It is spent once an edition has applied it, and a revert ends it.
async function shrunkListsSeen(
  db: Db,
  bundleId: string,
  now: Date,
): Promise<{ approved: ReadonlySet<string>; held: ReadonlySet<string> }> {
  const since = (days: number): SQL =>
    sql`${now.toISOString()}::timestamptz - make_interval(days => ${days}::int)`;
  const holdsIn = (value: SQL): SQL =>
    sql`jsonb_array_elements_text(case when jsonb_typeof(${value}) = 'array' then ${value}
                                       else '[]'::jsonb end) as h(name)`;
  // index: admin_actions_target; data_bundles_pkey
  const rows = await db.execute<{ name: string; approved: boolean }>(
    sql`select distinct h.name, true as approved
          from admin_actions a, ${holdsIn(sql`a.target -> 'holds'`)}
         where a.target ->> 'type' = 'data_bundle' and a.action = 'bundle.approve'
           and a.created_at >= ${since(APPROVAL_DAYS)}
           and starts_with(h.name, ${`${SHRUNK_HOLD}:`})
           and not exists (select 1 from admin_actions r
                           where r.target ->> 'type' = 'data_bundle' and r.action = 'bundle.revert'
                             and r.created_at >= a.created_at)
           and not exists (select 1 from data_bundles b
                           where (b.stats -> 'lists_accepted' ->> h.name)::timestamptz >= a.created_at)
        union all
        select distinct h.name, false
          from data_bundles b, ${holdsIn(sql`b.stats -> 'holds'`)}
         where b.kind in ('full', 'filings') and b.id <> ${bundleId}::uuid
           and coalesce(b.loaded_at, b.created_at) >= ${since(HOLD_QUIET_DAYS)}
           and starts_with(h.name, ${`${SHRUNK_HOLD}:`})`,
    'objects',
  );
  return {
    approved: new Set(rows.filter((row) => row.approved).map((row) => row.name)),
    held: new Set(rows.filter((row) => !row.approved).map((row) => row.name)),
  };
}

// Byte order of the state codes and keys.
function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function matcherOutcome(active: ActiveMatcher): MatchResult['matcher'] {
  return {
    status: active.status,
    version: active.status === 'none' ? null : active.version,
    reason: active.status === 'unusable' ? active.reason : null,
  };
}

/** Applies a loaded bundle's staged filings and certified results (PIPE-filing-match); idempotent by key. */
export async function matchFilings(
  db: Db,
  bundleId: string,
  opts: MatchOptions,
): Promise<MatchResult> {
  const today = localDateTimeIn(DATE_ZONE, opts.now).date;
  const { rows, sources } = await readStagedFilings(db, bundleId);
  const pairs = await loadNicknamePairs(db);
  // Once per run and outside the state transactions: every state decides with the same matcher.
  const active = await readActiveMatcher(db);
  const lists = await shrunkListsSeen(db, bundleId, opts.now);
  const ctx: RunContext = {
    bundleId,
    now: opts.now,
    today,
    approved: opts.approved,
    enqueue: opts.enqueue,
    log: opts.log,
    pairs,
    matcher: active.status === 'active' ? active.model : null,
    approvedLists: lists.approved,
  };
  const fullByState = new Map<string, FilingSourceEntry[]>();
  for (const s of sources) {
    if (s.snapshot === 'full') {
      const list = fullByState.get(s.state) ?? [];
      if (!list.some((entry) => entry.source === s.source)) {
        list.push(s);
      }
      fullByState.set(s.state, list);
    }
  }
  const rowsByState = new Map<string, StagedFiling[]>();
  for (const row of rows) {
    const list = rowsByState.get(row.state) ?? [];
    list.push(row);
    rowsByState.set(row.state, list);
  }
  const states = [...new Set([...rowsByState.keys(), ...fullByState.keys()])].sort(byCode);
  const totals: MatchCounts = {
    known: 0,
    matched: 0,
    created: 0,
    queued: 0,
    gone: 0,
    results_closed: 0,
    skipped: 0,
  };
  const holds: string[] = [];
  const failedGates: string[] = [];
  let notified = 0;
  await db.transaction((tx) => applyTakedowns(tx, { now: opts.now }));
  const baselines = await stateBaselines(db, ctx, states);
  for (const state of states) {
    try {
      const outcome = await db.transaction((tx) =>
        matchState(
          tx,
          ctx,
          state,
          rowsByState.get(state) ?? [],
          [...(fullByState.get(state) ?? [])].sort((x, y) => byCode(x.source, y.source)),
          baselines.get(state) ?? NO_BASELINE,
        ),
      );
      totals.known += outcome.counts.known;
      totals.matched += outcome.counts.matched;
      totals.created += outcome.counts.created;
      totals.queued += outcome.counts.queued;
      totals.gone += outcome.counts.gone;
      totals.skipped += outcome.counts.skipped;
      notified += outcome.notified;
      if (outcome.differs) {
        // The state's rows are kept, but someone is to look at the list, as with too many withdrawals.
        failedGates.push(`withdrawal:${state}`);
      }
      // The rest of the edition is in place either way; the hold is how an admin is asked, once.
      holds.push(
        ...outcome.shrunk
          .map((source) => shrunkHold(source, state))
          .filter((name) => !lists.held.has(name)),
      );
    } catch (error) {
      if (!(error instanceof StateRollback)) {
        throw error;
      }
      if (error.outcome === 'withdrawal') {
        failedGates.push(`withdrawal:${state}`);
      } else {
        holds.push(`new_candidacies:${state}`);
      }
    }
  }
  if (states.length > 0) {
    await analyzeMatchedTables(db);
  }
  totals.results_closed = await closeFromResults(db, bundleId, { now: opts.now, today });
  await recordOutcome(db, bundleId, {
    now: opts.now,
    approved: opts.approved,
    holds,
    failedGates,
    totals,
    notified,
  });
  return {
    status: holds.length > 0 ? 'held' : 'matched',
    holds,
    failedGates,
    match: totals,
    matcher: matcherOutcome(active),
  };
}

// Step 4 of the core: the bundle's stats, then its staged filings, results and filing sources go.
async function recordOutcome(
  db: Db,
  bundleId: string,
  outcome: {
    now: Date;
    approved: boolean;
    holds: readonly string[];
    failedGates: readonly string[];
    totals: MatchCounts;
    notified: number;
  },
): Promise<void> {
  const gates = JSON.stringify(
    outcome.failedGates.map((name) => ({ name, passed: false, detail: null })),
  );
  // Appends the failed gates whose name is not already recorded as failed.
  const newGates = sql`(select coalesce(jsonb_agg(g), '[]'::jsonb)
                        from jsonb_array_elements(${gates}::jsonb) g
                        where not coalesce(stats -> 'gates', '[]'::jsonb)
                                  @> jsonb_build_array(g))`;
  await db.transaction(async (tx) => {
    if (outcome.holds.length > 0) {
      const holds = JSON.stringify(outcome.holds);
      await tx.execute(
        sql`update data_bundles
            set status = 'held',
                stats = coalesce(stats, '{}'::jsonb) || jsonb_build_object(
                  'holds', coalesce(stats -> 'holds', '[]'::jsonb) ||
                    (select coalesce(jsonb_agg(h), '[]'::jsonb)
                     from jsonb_array_elements(${holds}::jsonb) h
                     where not coalesce(stats -> 'holds', '[]'::jsonb) @> jsonb_build_array(h)),
                  'gates', coalesce(stats -> 'gates', '[]'::jsonb) || ${newGates})
            where id = ${bundleId}::uuid`,
      );
    } else {
      await tx.execute(
        sql`update data_bundles
            set stats = coalesce(stats, '{}'::jsonb) || jsonb_build_object(
                  'matched_at', ${outcome.now.toISOString()}::text,
                  'match', ${JSON.stringify(outcome.totals)}::jsonb,
                  'notices', coalesce(stats -> 'notices', '{"deadline_changed": 0}'::jsonb)
                    || jsonb_build_object('new_candidacies', ${outcome.notified}::int),
                  'gates', coalesce(stats -> 'gates', '[]'::jsonb) || ${newGates})
                  || ${outcome.approved ? '{"match_approved": true}' : '{}'}::jsonb
            where id = ${bundleId}::uuid`,
      );
    }
    // index: staging.bundle_rows primary key (bundle_id, file, line)
    await tx.execute(
      sql`delete from staging.bundle_rows
          where bundle_id = ${bundleId}::uuid and file in ('filings', 'results', 'filing_sources')`,
    );
  });
}

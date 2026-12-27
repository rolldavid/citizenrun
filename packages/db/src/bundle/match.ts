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
  MatchCandidate,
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
import { candidacyStatusFromFilings, historyWith } from './match-status.ts';
import type { StatusStep } from './match-status.ts';
import { closeFromResults } from './results-close.ts';
import { releaseStaging } from './staging-room.ts';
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
  /** The lists that lack a tenth of their filings or more and are not held. */
  readonly lacking: readonly ListLacking[];
  /** The lists without a complete read for INCOMPLETE_DAYS or more that no edition told of lately. */
  readonly incomplete: readonly ListIncomplete[];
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
/** A list that lacks at least LACKING_ROWS_MIN filings and more than one in SHRUNK_PART has shrunk. */
const SHRUNK_PART = 4; // D-1145
const LACKING_ROWS_MIN = 3; // D-1140
/** One that lacks as many and at least one in NOTED_PART is told of, and counts. */
const NOTED_PART = 10; // D-1145
/** The least time between the two reads that withdraw a filing, beside their two days. */
const MISS_HOURS_MIN = 12; // D-1140
/** The hold of a shrunken list: `missing_filings:<source>:<ST>`. */
const SHRUNK_HOLD = 'missing_filings';
/** A list held once holds no other edition for this long, so one alert tells of it. */
const HOLD_QUIET_DAYS = 7; // D-1140
/** How long the approval of a held list waits for the next edition that has its source. */
const APPROVAL_DAYS = 2; // D-1140
/** How long a list may be without a complete read, and how long after it was told of it is told of again. */
const INCOMPLETE_DAYS = 7; // D-1145
/** Statuses a list prints of someone who runs no more. */
const ENDED_STATUSES: readonly CandidacyStatus[] = ['withdrawn', 'disqualified'];
const DAY_MS = 86_400_000;
/** The state of a list that spans states. */
const NATIONAL_STATE = 'US';
const RECENT_DAYS = 7; // PIPE-loader-hold-revert
const NEW_CANDIDACY_RATIO = 3; // PIPE-loader-hold-revert
/** The new candidacies a state may have in a day: a quiet one's first are no sign of a bad list (D-1135). */
const NEW_CANDIDACIES_FLOOR = 25;
const NOTICE_DELAY_SECONDS = 1800; // J-filings.match

/** What a held list lacked: when it was read, and its filings as FILING_HASH. */
type Lacking = { readonly at: string; readonly filings: readonly string[] };
/** A list that lacks a tenth of its filings or more, and is not held. */
export type ListLacking = {
  readonly source: string;
  readonly state: string;
  readonly missing: number;
  readonly known: number;
};

/** A list no read of the last `days` was complete of; `badRows` is 0 when a part of it is missing. */
export type ListIncomplete = {
  readonly source: string;
  /** NATIONAL_STATE for a list of several states. */
  readonly state: string;
  readonly badRows: number;
  readonly days: number;
};

type RunContext = {
  readonly bundleId: string;
  readonly now: Date;
  readonly today: string;
  readonly approved: boolean;
  readonly enqueue: Enqueue;
  readonly log: Logger | undefined;
  readonly pairs: NicknamePairs;
  readonly matcher: LinearModelFile | null;
  /** What each approved list lacked when it was held, by the name of its hold. */
  readonly approvedLists: ReadonlyMap<string, readonly Lacking[]>;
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

/** Filing `f` as a held edition remembers it: its key has a name in it, and the stats keep none. */
const FILING_HASH = sql`left(encode(sha256(convert_to(f.filing_key, 'UTF8')), 'hex'), 16)`;

/**
 * A list that was read at `at`: its rows are proof of what they have, and when the read was complete of
 * what they lack. Those of any other source of the bundle (`snapshot: 'none'`, no time, or other rows
 * than its entry counts) can be of an earlier edition, so they show neither.
 */
type FullRead = {
  readonly source: string;
  readonly at: string;
  readonly complete: boolean;
  /** The filings it has and no status is true of (D-1145). */
  readonly unstated: readonly string[];
};

function fullReadsOf(
  rows: readonly StagedFiling[],
  entries: readonly FilingSourceEntry[],
): { reads: FullRead[]; differing: FullRead[] } {
  const staged = new Map<string, number>();
  for (const row of rows) {
    staged.set(row.source, (staged.get(row.source) ?? 0) + 1);
  }
  const reads: FullRead[] = [];
  const differing: FullRead[] = [];
  for (const { source, fetched_at: at, rows: counted, complete, unstated = [] } of entries) {
    if (at !== null) {
      const read = { source, at, complete, unstated };
      ((staged.get(source) ?? 0) === counted ? reads : differing).push(read);
    }
  }
  return { reads, differing };
}

/**
 * The lists of the state that were read and have rows left out of the bundle (D-1147). They prove nobody
 * gone; who they lack is only asked about. A list of a state that fell back does not say `incomplete`:
 * its rows are of an earlier edition.
 */
function cutReadsOf(state: string, entries: readonly FilingSourceEntry[]): FullRead[] {
  return entries.flatMap(({ source, state: of, snapshot, fetched_at: at, incomplete }) =>
    of === state && snapshot === 'none' && at !== null && (incomplete ?? null) !== null
      ? [{ source, at, complete: false, unstated: [] }]
      : [],
  );
}

// Rule 1 for every known key of the state at once: status, source_url and last_seen_at (the time of
// the read, never that of its load) updated, gone_at and missed_at cleared, each recorded with the old
// values. Suppressed keys are left alone, and so are a filing of a source that was not read in full and
// one that a later read of its source than this bundle's already saw or lacked: an older row neither
// brings anyone back nor takes anyone off (D-1145).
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
                 coalesce(reads.at >= greatest(f.last_seen_at, f.missed_at), false) as seen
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
                 last_seen_at = prev.at, gone_at = null, missed_at = null
            from prev
           where f.filing_key = prev.filing_key and prev.seen
          returning f.filing_key
        ), changes as (
          insert into bundle_changes (bundle_id, table_name, row_key, op, before)
          select ${b}, 'candidacy_filings', jsonb_build_object('filing_key', prev.filing_key),
                 'update',
                 jsonb_build_object('status', prev.status, 'source_url', prev.source_url,
                                    'last_seen_at', prev.last_seen_at, 'gone_at', prev.gone_at,
                                    'missed_at', prev.missed_at)
          from prev
          where prev.seen
          returning 1
        )
        select prev.filing_key, prev.candidacy_id::text as candidacy_id,
               prev.seen as changed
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
  /** Candidacies whose filing an admin approved as missing. */
  approved: Set<string>;
  /** When each list that was read in full was read. */
  readAt: ReadonlyMap<string, Date>;
  /** Who runs by a filing that their list lacks at this read, as runsKey; read when first needed. */
  lacked: () => Promise<ReadonlySet<string>>;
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
      seenAt: work.readAt.get(row.source) ?? ctx.now,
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

/** Someone who runs in an election by a filing of a source. */
function runsKey(source: string, electionId: string, personId: string): string {
  return `${source}|${electionId}|${personId}`;
}

// The people the reads lack who run in elections to come, as runsKey.
async function lackedPeople(
  tx: Tx,
  ctx: RunContext,
  state: string,
  reads: readonly FullRead[],
): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  for (const { source, at, unstated } of reads) {
    // index: candidacy_filings_source; bundle_rows_key
    const rows = await tx.execute<{ person_id: string; election_id: string }>(
      sql`select c.person_id::text as person_id, c.election_id::text as election_id
            from ${filingsOfSource(ctx, state, source)}
             and ${RUNNING} and ${lackedBy(ctx, readTime(ctx, at), unstated)}`,
      'objects',
    );
    for (const row of rows) {
      found.add(runsKey(source, row.election_id, row.person_id));
    }
  }
  return found;
}

// Those of the candidates with the filing's last name who run in the same election and whom this read of
// its list lacks: the filing may be theirs under another first name, so an admin is asked before anyone
// is made a second candidate or shown as withdrawn (D-1145). Nobody when the filing's person runs there
// already.
async function renamedFrom(
  tx: Tx,
  row: StagedFiling,
  electionId: string,
  candidates: readonly MatchCandidate[],
  personId: string | null,
  work: StateWork,
): Promise<readonly MatchCandidate[]> {
  const sameLast = candidates.filter(
    (c) => c.sameLast && !c.notSamePerson && c.personId !== personId,
  );
  if (sameLast.length === 0) {
    return [];
  }
  const lacked = await work.lacked();
  const found = sameLast.filter((c) => lacked.has(runsKey(row.source, electionId, c.personId)));
  if (found.length === 0 || personId === null) {
    return found;
  }
  // index: candidacies_person_election_key
  const runs = await tx.execute(
    sql`select 1 from candidacies
        where person_id = ${personId}::uuid and election_id = ${electionId}::uuid`,
    'objects',
  );
  return runs.length > 0 ? [] : found;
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
  const matched = decision.decision === 'match' ? decision : null;
  const renamed = await renamedFrom(
    tx,
    row,
    election.electionId,
    candidates,
    matched?.personId ?? null,
    work,
  );
  if (renamed.length > 0) {
    const scores = [
      ...(matched === null ? [] : [[matched.personId, matched.confidence] as const]),
      ...renamed.map((c) => [c.personId, c.nameSim] as const),
    ];
    const suggested = scores.map(([personId, score]) => ({
      person_id: personId,
      office_id: office.officeId,
      election_id: election.electionId,
      score,
      reasons: ['name_similar_in_jurisdiction'],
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

/** Whether filing `f` is of someone who runs: one printed as withdrawn tells nothing of a list (D-1145). */
const RUNNING = sql`f.status <> all(${sql.param([...ENDED_STATUSES])}::text[])`;

/** What one read of a source says about the filings of elections to come it had, without those gone. */
type ReadOfSource = {
  /** All the read lacks, also of those who run no more. */
  lacking: number;
  /** Those of the running candidates. */
  known: number;
  /** Those the read lacks and an earlier one had, without the approved. */
  missing: number;
  /** Those of them an approval covers. */
  approved: number;
  /** The missing, as FILING_HASH. */
  filings: string[];
};

// Whether an approval covers filing `f`: the edition it was given for lacked the filing, and no read
// since then had it. So it says nothing of any other filing, and nothing more once the list is whole
// again (D-1145).
function approvedFiling(ctx: RunContext, state: string, source: string): SQL {
  const pairs = (ctx.approvedLists.get(shrunkHold(source, state)) ?? []).flatMap(
    ({ at, filings }) => filings.map((filing) => ({ at, filing })),
  );
  return sql`exists (
    select 1 from unnest(${sql.param(pairs.map((pair) => pair.filing))}::text[],
                         ${sql.param(pairs.map((pair) => pair.at))}::timestamptz[]) as a(filing, at)
    where a.filing = ${FILING_HASH} and f.last_seen_at <= a.at)`;
}

// The filings `f` of one source and state whose election is today or later and which are not gone.
function filingsOfSource(ctx: RunContext, state: string, source: string): SQL {
  return sql`candidacy_filings f
        join candidacies c on c.id = f.candidacy_id
        join elections e on e.id = c.election_id
       where f.source = ${source} and f.gone_at is null and starts_with(f.filing_key, ${`${state}|`})
         and e.election_date >= ${ctx.today}::date`;
}

// Whether a read at `read` lacks filing `f`: the bundle has no row of it, the read says of none that it
// has no status, and it was last seen before.
function lackedBy(ctx: RunContext, read: SQL, unstated: readonly string[]): SQL {
  return sql`(f.last_seen_at < ${read}
    and ${FILING_HASH} <> all(${sql.param([...unstated])}::text[]) and not exists (
    select 1 from staging.bundle_rows s
    where s.bundle_id = ${ctx.bundleId}::uuid and s.file = 'filings'
      and s.source_key = f.filing_key))`;
}

/** The time of a read as SQL: a clock ahead of this one never dates it later than its load. */
function readTime(ctx: RunContext, at: string): SQL {
  return sql`least(${at}::timestamptz, ${ctx.now.toISOString()}::timestamptz)`;
}

async function readOfSource(
  tx: Tx,
  ctx: RunContext,
  state: string,
  { source, at, unstated }: Omit<FullRead, 'complete'>,
): Promise<ReadOfSource> {
  // index: candidacy_filings_source; bundle_rows_key
  const [row] = await tx.execute<ReadOfSource>(
    sql`with known as materialized (
          select ${FILING_HASH} as filing, ${RUNNING} as running,
                 ${lackedBy(ctx, readTime(ctx, at), unstated)} as missing,
                 ${approvedFiling(ctx, state, source)} as approved
            from ${filingsOfSource(ctx, state, source)}
        )
        select count(*) filter (where missing)::int as lacking,
               count(*) filter (where running)::int as known,
               count(*) filter (where running and missing and not approved)::int as missing,
               count(*) filter (where running and missing and approved)::int as approved,
               coalesce(array_agg(filing) filter (where running and missing and not approved), '{}')
                 as filings
        from known`,
    'objects',
  );
  return row ?? { lacking: 0, known: 0, missing: 0, approved: 0, filings: [] };
}

// Rule 4 for one list that was read completely. A filing of an election today or later that the read
// lacks is only remembered as missed (missed_at, the time of the read); it gets gone_at when a second
// such read, of a later day of DATE_ZONE and at least MISS_HOURS_MIN later, lacks it too (D-1140). So two
// editions with one read, or with two reads of one day, count once, and a filing seen in between starts
// again. A read that is not later than the last sight of a filing says nothing about it. A filing is not
// gone while the list has a row nothing was made of that can be the same person: an admin is asked about
// them, or the names are the same (D-1145). Every write is recorded. A held election's filings are never
// marked gone (D-328). A list that has shrunk counts for nothing until an admin approves it; then what it
// lacked is gone at once. Returns the list when it waits for that or is to be told of.
async function markGone(
  tx: Tx,
  ctx: RunContext,
  state: string,
  list: FullRead,
  work: StateWork,
): Promise<{ held?: Lacking; noted?: ListLacking }> {
  const { source, at, unstated } = list;
  const { filings, ...found } = await readOfSource(tx, ctx, state, list);
  if (found.lacking === 0) {
    return {};
  }
  const rest = found.known - found.approved;
  const many = found.missing >= LACKING_ROWS_MIN;
  const shrunk = many && found.missing * SHRUNK_PART > rest;
  if (shrunk) {
    ctx.log?.warn('filings.list_shrunk', { state, source, ...found });
  }
  const b = sql`${ctx.bundleId}::uuid`;
  const now = sql`${ctx.now.toISOString()}::timestamptz`;
  const read = readTime(ctx, at);
  const dayOf = (time: SQL): SQL => sql`(${time} at time zone ${DATE_ZONE})::date`;
  const second = sql`(${MISSED} and ${dayOf(sql`f.missed_at`)} < ${dayOf(read)}
                      and ${read} - f.missed_at >= make_interval(hours => ${MISS_HOURS_MIN}::int))`;
  const nameOf = (key: SQL): SQL => sql`lower(regexp_replace(${key}, '^.*[|]', ''))`;
  // index: candidacy_filings_source; bundle_rows_key; unmatched_filings_filing_key_key
  const written = await tx.execute<{ candidacy_id: string; gone: boolean; approved: boolean }>(
    sql`with unplaced as materialized (
          select ${nameOf(sql`u.filing_key`)} as name, u.suggested,
                 lower(s.data -> 'raw' ->> 'first_name') as first_name,
                 lower(s.data -> 'raw' ->> 'last_name') as last_name
            from staging.bundle_rows s
            join unmatched_filings u on u.filing_key = s.source_key
           where s.bundle_id = ${b} and s.file = 'filings' and u.source = ${source}
             and u.resolution is distinct from 'rejected'
             and not exists (select 1 from candidacy_filings k where k.filing_key = u.filing_key)
        ), lacking as materialized (
          select f.filing_key, f.status, f.source_url, f.last_seen_at, f.missed_at, ${MISSED} as missed,
                 ${approvedFiling(ctx, state, source)} as approved, ${second} as second,
                 exists (
                   select 1 from unplaced u
                   where u.name = ${nameOf(sql`f.filing_key`)}
                      or (u.first_name = lower(c.first_name) and u.last_name = lower(c.last_name))
                      or u.suggested @> jsonb_build_array(jsonb_build_object(
                           'person_id', c.person_id, 'election_id', c.election_id))) as unplaced
            from ${filingsOfSource(ctx, state, source)} and ${lackedBy(ctx, read, unstated)}
        ), marked as (
          select l.*, (l.approved or l.second) and not l.unplaced as due from lacking l
           where l.approved or not ${shrunk}::boolean
        ), upd as (
          update candidacy_filings f
             set missed_at = case when l.missed then f.missed_at else ${read} end,
                 gone_at = case when l.due then ${now} end
            from marked l
           where f.filing_key = l.filing_key and (l.due or not l.missed)
          returning f.filing_key, f.candidacy_id, f.gone_at is not null as gone, l.approved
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
        select upd.candidacy_id::text as candidacy_id, upd.gone, upd.approved from upd`,
    'objects',
  );
  // One missed for the first time changes no status, so its candidacy is not touched.
  const gone = written.filter((row) => row.gone);
  for (const row of gone) {
    work.touched.add(row.candidacy_id);
    if (row.approved) {
      work.approved.add(row.candidacy_id);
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
  if (shrunk) {
    const readAt = new Date(Math.min(Date.parse(at), ctx.now.getTime())).toISOString();
    return { held: { at: readAt, filings } };
  }
  return many && found.missing * NOTED_PART >= rest
    ? { noted: { source, state, missing: found.missing, known: rest } }
    : {};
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
      const absent = next === 'withdrawn' && !own.some((f) => !f.gone && f.status === next);
      const last = Array.isArray(c.status_history)
        ? (c.status_history.at(-1) as Partial<StatusStep> | undefined)
        : undefined;
      // A withdrawal by absence that a source now states is one of that source from here on.
      if (next === c.status && !(next === 'withdrawn' && !absent && last?.absent === true)) {
        continue;
      }
      // The source of the change: a present filing that states it, else the latest filing.
      const source =
        own.find((f) => !f.gone && f.status === next)?.source_url ??
        own[0]?.source_url ??
        c.source_url;
      const history = historyWith(c.status_history, {
        status: next,
        on: ctx.today,
        source_url: source,
        ...(absent ? { absent } : {}),
      });
      await tx.execute(
        sql`update candidacies
            set status = ${next}, status_history = ${JSON.stringify(history)}::jsonb
            where id = ${c.id}::uuid`,
      );
      await record({
        table: 'candidacies',
        rowKey: { id: c.id },
        op: 'update',
        before: { status: c.status, status_history: c.status_history },
      });
      if (next !== c.status) {
        changes.push({ id: c.id, from: c.status, to: next });
      }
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
  cut: readonly FullRead[],
): Promise<{
  counts: StateCounts;
  notified: number;
  /** A list has other rows than its entry counts, and lacks some that are known. */
  differs: boolean;
  /** What the lists lack that have shrunk and wait for an admin, by the names of their holds. */
  shrunk: ReadonlyMap<string, Lacking>;
  lacking: readonly ListLacking[];
}> {
  const record = changeRecorderFor(tx, ctx.bundleId);
  const { reads, differing } = fullReadsOf(rows, fullSources);
  const caches: Caches = { offices: new Map(), elections: new Map() };
  let lackedNow: Promise<ReadonlySet<string>> | undefined;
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
    lacked: () => (lackedNow ??= lackedPeople(tx, ctx, state, [...reads, ...cut])),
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
  const shrunk = new Map<string, Lacking>();
  const lacking: ListLacking[] = [];
  for (const read of reads.filter(({ complete }) => complete)) {
    const { held, noted } = await markGone(tx, ctx, state, read, work);
    if (held !== undefined) {
      shrunk.set(shrunkHold(read.source, state), held);
    }
    if (noted !== undefined) {
      lacking.push(noted);
    }
  }
  let differs = false;
  for (const { source, unstated } of differing) {
    // Whichever read these rows are of, someone is to know when the edition lacks some.
    const at = ctx.now.toISOString();
    const { missing, known } = await readOfSource(tx, ctx, state, {
      source,
      at,
      unstated,
    });
    if (missing > 0) {
      ctx.log?.warn('filings.rows_differ', { state, source, missing, known });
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
  return { counts: work.counts, notified, differs, shrunk, lacking };
}

// What the admins' approvals of shrunken lists cover, and the holds that need no other for now: those an
// edition of the last days was held for and no admin has approved. An approval is the log's own row
// (E-ADM-04) and covers what the edition it was given for lacked (approvedFiling); a revert ends it.
async function shrunkListsSeen(
  db: Db,
  bundleId: string,
  now: Date,
): Promise<{ approved: ReadonlyMap<string, readonly Lacking[]>; held: ReadonlySet<string> }> {
  const since = (days: number): SQL =>
    sql`${now.toISOString()}::timestamptz - make_interval(days => ${days}::int)`;
  const holdsIn = (value: SQL): SQL =>
    sql`jsonb_array_elements_text(case when jsonb_typeof(${value}) = 'array' then ${value}
                                       else '[]'::jsonb end) as h(name)`;
  const approvalOfBundle = sql`a.target ->> 'type' = 'data_bundle' and a.action = 'bundle.approve'
                               and a.target ->> 'id' = b.id::text`;
  // index: admin_actions_target; data_bundles_pkey
  const rows = await db.execute<{ name: string; lacking: Lacking | null }>(
    sql`select h.name, b.stats -> 'lists_lacking' -> h.name as lacking
          from admin_actions a
          join data_bundles b on ${approvalOfBundle}
          cross join ${holdsIn(sql`a.target -> 'holds'`)}
         where a.created_at >= ${since(APPROVAL_DAYS)}
           and jsonb_typeof(b.stats -> 'lists_lacking' -> h.name) = 'object'
           and not exists (select 1 from admin_actions r
                           where r.target ->> 'type' = 'data_bundle' and r.action = 'bundle.revert'
                             and r.created_at >= a.created_at)
        union all
        select distinct h.name, null::jsonb
          from data_bundles b, ${holdsIn(sql`b.stats -> 'holds'`)}
         where b.kind in ('full', 'filings') and b.id <> ${bundleId}::uuid
           and coalesce(b.loaded_at, b.created_at) >= ${since(HOLD_QUIET_DAYS)}
           and starts_with(h.name, ${`${SHRUNK_HOLD}:`})
           and not exists (select 1 from admin_actions a where ${approvalOfBundle})`,
    'objects',
  );
  const approved = new Map<string, Lacking[]>();
  const held = new Set<string>();
  for (const { name, lacking } of rows) {
    if (lacking === null) {
      held.add(name);
    } else {
      approved.set(name, [...(approved.get(name) ?? []), lacking]);
    }
  }
  return { approved, held };
}

// The lists of the bundle that no read of the last INCOMPLETE_DAYS was complete of, one entry a list, but
// none an edition of those days told of. Which one told of a list is in its stats, so that a week is one.
async function incompleteLists(
  db: Db,
  sources: readonly FilingSourceEntry[],
  now: Date,
): Promise<readonly ListIncomplete[]> {
  const found = new Map<string, ListIncomplete>();
  for (const { source, state, incomplete } of sources) {
    const days = Math.floor((now.getTime() - Date.parse(incomplete?.since ?? '')) / DAY_MS);
    if (!incomplete || !(days >= INCOMPLETE_DAYS)) {
      continue;
    }
    const other = found.get(source);
    found.set(source, {
      source,
      state: other === undefined || other.state === state ? state : NATIONAL_STATE,
      badRows: incomplete.bad_rows,
      days,
    });
  }
  if (found.size === 0) {
    return [];
  }
  // index: none (data_bundles has one row an edition)
  const told = await db.execute<{ source: string }>(
    sql`select distinct l.key as source
          from data_bundles b, jsonb_each_text(b.stats -> 'lists_incomplete') l
         where b.kind in ('full', 'filings')
           and l.value::timestamptz > ${now.toISOString()}::timestamptz
                                      - make_interval(days => ${INCOMPLETE_DAYS}::int)`,
    'objects',
  );
  for (const { source } of told) {
    found.delete(source);
  }
  return [...found.values()].sort((a, b) => byCode(a.source, b.source));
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
  const listsLacking: Record<string, Lacking> = {};
  const lacking: ListLacking[] = [];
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
          cutReadsOf(state, sources),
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
      for (const [name, lacked] of outcome.shrunk) {
        if (!lists.held.has(name)) {
          holds.push(name);
          listsLacking[name] = lacked;
        }
      }
      lacking.push(...outcome.lacking);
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
  const incomplete = await incompleteLists(db, sources, opts.now);
  await recordOutcome(db, bundleId, {
    now: opts.now,
    incomplete,
    approved: opts.approved,
    holds,
    listsLacking,
    failedGates,
    totals,
    notified,
  });
  await releaseStaging(db, 'bundle_rows', opts.log);
  return {
    status: holds.length > 0 ? 'held' : 'matched',
    holds,
    failedGates,
    lacking,
    incomplete,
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
    incomplete: readonly ListIncomplete[];
    approved: boolean;
    holds: readonly string[];
    listsLacking: Readonly<Record<string, Lacking>>;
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
  const told = Object.fromEntries(
    outcome.incomplete.map(({ source }) => [source, outcome.now.toISOString()]),
  );
  await db.transaction(async (tx) => {
    if (outcome.incomplete.length > 0) {
      await tx.execute(
        sql`update data_bundles
            set stats = coalesce(stats, '{}'::jsonb) || jsonb_build_object(
                  'lists_incomplete', coalesce(stats -> 'lists_incomplete', '{}'::jsonb) ||
                    ${JSON.stringify(told)}::jsonb)
            where id = ${bundleId}::uuid`,
      );
    }
    if (outcome.holds.length > 0) {
      const holds = JSON.stringify(outcome.holds);
      await tx.execute(
        sql`update data_bundles
            set status = 'held',
                stats = coalesce(stats, '{}'::jsonb) || jsonb_build_object(
                  'lists_lacking', coalesce(stats -> 'lists_lacking', '{}'::jsonb) ||
                    ${JSON.stringify(outcome.listsLacking)}::jsonb,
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

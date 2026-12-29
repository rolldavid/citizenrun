import {
  NOTIFICATION_INSERT_MAX,
  REMINDER_THRESHOLDS,
  deadlineReminderRow,
  electionStandsAloneSql,
  electionStandsSql,
  insertNotificationRows,
  officeZoneSql,
  reminderClosed,
  windowTracksSql,
} from '@citizenrun/db';
import type { Db, NotificationInsert, ReminderThreshold } from '@citizenrun/db';
import {
  dayDispute,
  daysUntil,
  headlineDispute,
  isTrackKind,
  localDateTimeIn,
  newId,
  resolveNotificationSetting,
  speakingTracks,
  sureWindow,
  trackDispute,
  trackSelected,
} from '@citizenrun/shared';
import type { TrackDays, WindowConflicts, WindowDispute, WindowTrack } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { reminderElectionId } from './ballot-track.ts';
import type { ElectionFacts } from './ballot-track.ts';
import { enqueuePushFor } from './batching.ts';

/** The declarations, or the follows, one batch reads and writes in one transaction. */
const BATCH_SIZE = 1000;

/** The last United States zone to change date, so no open deadline is dropped from the window. */
const WINDOW_ZONE = 'Pacific/Pago_Pago';

/** A missed run is caught up for two days at most. */
const MAX_CATCH_UP_DAYS = 2;

/** The thresholds at which a declared office is also emailed, when the user opted in. */
const EMAIL_THRESHOLDS: ReadonlySet<ReminderThreshold> = new Set([14, 3]);

const DAY_MS = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** One office whose deadline one user is reminded of. */
type ReminderPair = {
  kind: 'declared' | 'followed';
  userId: string;
  officeId: string;
  electionId: string;
  /** Null for a followed office. */
  declarationId: string | null;
  /** An earlier run of the user for the office has ended. */
  again: boolean;
  closesOn: string | null;
  closesTime: string | null;
  /** What sources differ on for this date. */
  dispute: WindowDispute;
  timezone: string | null;
  settings: unknown;
};

type RunCounts = { declaredPairs: number; followedPairs: number; inserted: number; emails: number };

/** A calendar date `days` after `date`, computed on its parts; never a Date built from the string. */
export function addDays(date: string, days: number): string {
  const match = DATE_PATTERN.exec(date);
  if (match === null) {
    throw new RangeError('Not a calendar date.');
  }
  const instant = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + days * DAY_MS,
  );
  return instant.toISOString().slice(0, 10);
}

/**
 * The reminder due with `d` whole days left: the smallest threshold at least `d`, when it is at
 * most two days late. Null on a passed deadline, beyond 30 days, or between thresholds.
 */
export function dueThreshold(d: number): ReminderThreshold | null {
  const t = nextThreshold(d);
  return t === null || t - d > MAX_CATCH_UP_DAYS ? null : t;
}

// The smallest threshold at least `d`; null on a passed deadline or beyond 30 days.
function nextThreshold(d: number): ReminderThreshold | null {
  return d < 0
    ? null
    : ([...REMINDER_THRESHOLDS].sort((a, b) => a - b).find((threshold) => threshold >= d) ?? null);
}

function throwIfAborted(ctx: JobContext): void {
  if (ctx.signal.aborted) {
    throw new RetryableJobError('shutdown');
  }
}

type DeclaredRow = {
  declaration_id: string;
  user_id: string;
  office_id: string;
  /** Null also when the stored election is retired or past (L-ballot-select rule 5). */
  stored_election_id: string | null;
  ballot_line: string | null;
  again: boolean;
  notification_settings: unknown;
  partisan: boolean | null;
  next_election_id: string | null;
  timezone: string | null;
  election_id: string;
  track: string;
  /** Every filing track kind of the track's election (D-959). */
  election_tracks: string[] | null;
  closes_on: string | null;
  closes_time: string | null;
  conflict: WindowConflicts;
};

type ElectionRow = {
  id: string;
  office_id: string;
  kind: string;
  party: string | null;
  filing_deadline: string | null;
};

// One batch of open declarations with a track closing in the window, or with an election whose
// sources differ on a date, keyset by declaration id.
async function declaredIds(
  db: Db,
  window: { from: string; to: string },
  after: string,
): Promise<string[]> {
  // index: filing_tracks_closes; declarations_office; elections_office
  const rows = await db.execute<{ id: string }>(
    sql`select distinct d.id
        from filing_tracks t
        join elections e on e.id = t.election_id and e.retired_at is null
        join offices o on o.id = e.office_id and o.retired_at is null and not o.placeholder
        join declarations d on d.office_id = o.id and d.ended_at is null
        join users u on u.id = d.user_id and u.status = 'active'
        where t.closes_on between ${window.from}::date and ${window.to}::date
          and ${electionStandsAloneSql('e')}
          and d.id > ${after}::uuid
        union
        select d.id
        from declarations d
        join elections e on e.office_id = d.office_id and e.retired_at is null
          and e.deadline_conflict is not null
        join offices o on o.id = d.office_id and o.retired_at is null and not o.placeholder
        join users u on u.id = d.user_id and u.status = 'active'
        where d.ended_at is null and ${electionStandsAloneSql('e')}
          and d.id > ${after}::uuid
        order by id
        limit ${BATCH_SIZE}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

// The tracks the declarations' ballot lines select, in the window, ordered per declaration by
// closing date, the runner's own before the incumbent track, then track: of the tracks closing on
// one day, which share a dedupe key, the first gives the row its closing time.
async function declaredPairs(
  db: Db,
  ids: readonly string[],
  window: { from: string; to: string; today: string },
): Promise<ReminderPair[]> {
  const candidates = await db.execute<DeclaredRow>(
    sql`select d.id as declaration_id, d.user_id, d.office_id,
               (select s.id from elections s
                where s.id = d.election_id and s.retired_at is null
                  and s.election_date >= ${window.today}::date) as stored_election_id,
               d.ballot_line,
               exists (select 1 from declarations p
                       where p.user_id = d.user_id and p.office_id = d.office_id
                         and p.ended_at is not null) as again,
               u.notification_settings, o.partisan, o.next_election_id, ${officeZoneSql('j')} as timezone,
               t.election_id, t.track,
               (select array_agg(ft.track order by ft.track) from filing_tracks ft
                where ft.election_id = e.id) as election_tracks,
               t.closes_on::text as closes_on,
               to_char(t.closes_time, 'HH24:MI') as closes_time, e.deadline_conflict as conflict
        from declarations d
        join users u on u.id = d.user_id
        join offices o on o.id = d.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        join elections e on e.office_id = o.id and e.retired_at is null
        join filing_tracks t on t.election_id = e.id
          and (t.closes_on between ${window.from}::date and ${window.to}::date
               or e.deadline_conflict is not null)
        where d.id = any(${sql.param(ids)}::uuid[]) and ${electionStandsSql('e', 'j')}`,
    'objects',
  );
  const unchosen = [
    ...new Set(
      candidates.filter((row) => row.stored_election_id === null).map((row) => row.office_id),
    ),
  ];
  const electionsByOffice = new Map<string, ElectionFacts[]>();
  if (unchosen.length > 0) {
    const elections = await db.execute<ElectionRow>(
      sql`select e.id, e.office_id, e.kind, e.party, e.filing_deadline::text as filing_deadline
          from elections e
          where e.office_id = any(${sql.param(unchosen)}::uuid[]) and e.retired_at is null
            and ${electionStandsAloneSql('e')}`,
      'objects',
    );
    for (const election of elections) {
      const list = electionsByOffice.get(election.office_id) ?? [];
      list.push({
        id: election.id,
        kind: election.kind,
        party: election.party,
        filingDeadline: election.filing_deadline,
      });
      electionsByOffice.set(election.office_id, list);
    }
  }
  const kept = candidates.filter((row) => {
    const chosen = reminderElectionId(
      { electionId: row.stored_election_id, ballotLine: row.ballot_line },
      { nextElectionId: row.next_election_id },
      electionsByOffice.get(row.office_id) ?? [],
      window.today,
    );
    return (
      row.election_id === chosen &&
      isTrackKind(row.track) &&
      trackSelected(row.ballot_line, row.partisan, row.track, row.election_tracks ?? [])
    );
  });
  kept.sort(
    (a, b) =>
      compareText(a.declaration_id, b.declaration_id) ||
      compareText(a.closes_on ?? '', b.closes_on ?? '') ||
      Number(a.track === 'incumbent') - Number(b.track === 'incumbent') ||
      compareText(a.track, b.track),
  );
  const disputeOf = (row: DeclaredRow): WindowDispute =>
    trackDispute(
      { track: row.track, opensOn: null, closesOn: row.closes_on, closesTime: row.closes_time },
      row.conflict,
    );
  const asked = kept.map((row) => ({ row, dispute: disputeOf(row) }));
  const byRun = new Map<string, TrackDays[]>();
  for (const { row, dispute } of asked) {
    const days = byRun.get(row.declaration_id) ?? [];
    const closesOn = dispute.closes === null ? row.closes_on : null;
    days.push({ track: row.track, closesOn, unsettled: dispute.closes });
    byRun.set(row.declaration_id, days);
  }
  // A disputed day of a few is not announced to a run that has a track of its own, and no other track
  // makes the disputed day of its own sure.
  const told = asked.filter(({ row, dispute }) => {
    const days = byRun.get(row.declaration_id) ?? [];
    return dispute.closes === null
      ? row.closes_on === null || dayDispute(row.closes_on, days) === null
      : speakingTracks(days).some(({ track }) => track === row.track);
  });
  return told.map(({ row, dispute }) => ({
    kind: 'declared',
    userId: row.user_id,
    officeId: row.office_id,
    electionId: row.election_id,
    declarationId: row.declaration_id,
    again: row.again,
    closesOn: row.closes_on,
    closesTime: row.closes_time,
    dispute,
    timezone: row.timezone,
    settings: row.notification_settings,
  }));
}

type DatedPair = ReminderPair & { closesOn: string; unsettled: boolean };

// A closing day sources differ on is named to nobody, and neither is such an hour. A runner alone is
// told once, by the first of the days, that it is not settled.
function surePair(pair: ReminderPair): DatedPair[] {
  const { closes } = pair.dispute;
  if (closes !== null) {
    return pair.kind === 'declared'
      ? [{ ...pair, closesOn: closes.first, closesTime: null, unsettled: true }]
      : [];
  }
  const { closesOn, closesTime } = sureWindow({ ...pair, opensOn: null }, pair.dispute);
  return closesOn === null ? [] : [{ ...pair, closesOn, closesTime, unsettled: false }];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type FollowedRow = {
  user_id: string;
  office_id: string;
  election_id: string;
  filing_deadline: string;
  filing_deadline_time: string | null;
  timezone: string | null;
  notification_settings: unknown;
  conflict: WindowConflicts;
  window_tracks: WindowTrack[] | null;
};

// One batch of one state's followed offices whose headline deadline is in the window, keyset by
// (follower, office). A follower with an open declaration on the office is left to the declared scan.
async function followedPairs(
  db: Db,
  state: string,
  window: { from: string; to: string },
  after: { userId: string; officeId: string },
): Promise<ReminderPair[]> {
  // index: offices_state_deadline; follows_target
  const rows = await db.execute<FollowedRow>(
    sql`select f.follower_id as user_id, o.id as office_id, o.next_election_id as election_id,
               e.filing_deadline::text as filing_deadline,
               to_char(e.filing_deadline_time, 'HH24:MI') as filing_deadline_time,
               ${officeZoneSql('j')} as timezone, u.notification_settings,
               e.deadline_conflict as conflict, ${windowTracksSql('e')} as window_tracks
        from offices o
        join elections e on e.id = o.next_election_id and e.retired_at is null
        join jurisdictions j on j.id = o.jurisdiction_id
        join follows f on f.target_type = 'office' and f.target_id = o.id
        join users u on u.id = f.follower_id and u.status = 'active'
        where o.state = ${state} and o.retired_at is null and not o.placeholder
          and o.next_filing_deadline between ${window.from}::date and ${window.to}::date
          and e.filing_deadline is not null and ${electionStandsSql('e', 'j')}
          and not exists (select 1 from declarations d
                          where d.user_id = f.follower_id and d.office_id = o.id
                            and d.ended_at is null)
          and (f.follower_id, o.id) > (${after.userId}::uuid, ${after.officeId}::uuid)
        order by f.follower_id, o.id
        limit ${BATCH_SIZE}`,
    'objects',
  );
  return rows.map((row) => ({
    kind: 'followed',
    userId: row.user_id,
    officeId: row.office_id,
    electionId: row.election_id,
    declarationId: null,
    again: false,
    closesOn: row.filing_deadline,
    closesTime: row.filing_deadline_time,
    dispute: headlineDispute(
      { opensOn: null, closesOn: row.filing_deadline, closesTime: row.filing_deadline_time },
      (row.window_tracks ?? []).map((track) => ({ ...track, opensOn: null })),
      row.conflict,
    ),
    timezone: row.timezone,
    settings: row.notification_settings,
  }));
}

type DueRow = { insert: NotificationInsert; pair: DatedPair; threshold: ReminderThreshold };

// The reminder each pair is due today, at most one per user and dedupe key: the first pair wins, and
// when its closing minute has passed no later one of the day speaks for it.
function dueRows(pairs: readonly ReminderPair[], now: Date): DueRow[] {
  const seen = new Set<string>();
  const due: DueRow[] = [];
  for (const pair of pairs.flatMap(surePair)) {
    const d = daysUntil(pair.closesOn, pair.timezone, now);
    const threshold = pair.unsettled ? nextThreshold(d) : dueThreshold(d);
    if (threshold === null) {
      continue;
    }
    const row = deadlineReminderRow({
      electionId: pair.electionId,
      officeId: pair.officeId,
      declarationId: pair.declarationId,
      again: pair.again,
      days: d,
      threshold,
      closesOn: pair.closesOn,
      closesTime: pair.closesTime,
      unsettled: pair.unsettled,
    });
    const key = `${pair.userId} ${row.dedupeKey}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (reminderClosed(pair, pair.timezone, now)) {
      continue;
    }
    due.push({ insert: { ...row, id: newId(), userId: pair.userId }, pair, threshold });
  }
  return due;
}

// Writes one batch's reminders in one transaction and queues, with each inserted row, its push
// when the push setting is on, and for a declared office at 14 or 3 days its opted-in email.
async function writeBatch(
  ctx: JobContext,
  pairs: readonly ReminderPair[],
  now: Date,
): Promise<{ inserted: number; emails: number }> {
  const due = dueRows(pairs, now);
  if (due.length === 0) {
    return { inserted: 0, emails: 0 };
  }
  const byId = new Map(due.map((row) => [row.insert.id, row]));
  return ctx.db.transaction(async (tx) => {
    let inserted = 0;
    let emails = 0;
    for (let start = 0; start < due.length; start += NOTIFICATION_INSERT_MAX) {
      const chunk = due.slice(start, start + NOTIFICATION_INSERT_MAX).map((row) => row.insert);
      for (const created of await insertNotificationRows(tx, chunk)) {
        const row = byId.get(created.id);
        if (row === undefined) {
          continue;
        }
        inserted += 1;
        const { pair, threshold } = row;
        if (resolveNotificationSetting(pair.settings, 'deadline_reminder', 'push')) {
          await enqueuePushFor(ctx.enqueue, tx, {
            id: created.id,
            userId: created.userId,
            type: 'deadline_reminder',
          });
        }
        if (
          pair.kind === 'declared' &&
          (pair.unsettled || EMAIL_THRESHOLDS.has(threshold)) &&
          resolveNotificationSetting(pair.settings, 'deadline_reminder', 'email')
        ) {
          await ctx.enqueue(
            'notify.email',
            { template: 'deadline_reminder', notificationId: created.id },
            { tx },
          );
          emails += 1;
        }
      }
    }
    return { inserted, emails };
  });
}

async function runDeclared(
  ctx: JobContext,
  window: { from: string; to: string; today: string },
  now: Date,
  counts: RunCounts,
): Promise<void> {
  let after = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    throwIfAborted(ctx);
    const ids = await declaredIds(ctx.db, window, after);
    if (ids.length === 0) {
      return;
    }
    const pairs = await declaredPairs(ctx.db, ids, window);
    const written = await writeBatch(ctx, pairs, now);
    counts.declaredPairs += pairs.length;
    counts.inserted += written.inserted;
    counts.emails += written.emails;
    ctx.log.info('notify.deadlines.batch', {
      kind: 'declared',
      pairs: pairs.length,
      inserted: written.inserted,
    });
    await ctx.touch();
    const last = ids.at(-1);
    if (ids.length < BATCH_SIZE || last === undefined) {
      return;
    }
    after = last;
  }
}

async function runFollowed(
  ctx: JobContext,
  window: { from: string; to: string },
  now: Date,
  counts: RunCounts,
): Promise<void> {
  const states = await ctx.db.execute<{ state: string }>(
    sql`select state from state_rules order by state`,
    'objects',
  );
  for (const { state } of states) {
    let after = {
      userId: '00000000-0000-0000-0000-000000000000',
      officeId: '00000000-0000-0000-0000-000000000000',
    };
    for (;;) {
      throwIfAborted(ctx);
      const pairs = await followedPairs(ctx.db, state, window, after);
      if (pairs.length === 0) {
        break;
      }
      const written = await writeBatch(ctx, pairs, now);
      counts.followedPairs += pairs.length;
      counts.inserted += written.inserted;
      ctx.log.info('notify.deadlines.batch', {
        kind: 'followed',
        pairs: pairs.length,
        inserted: written.inserted,
      });
      await ctx.touch();
      const last = pairs.at(-1);
      if (pairs.length < BATCH_SIZE || last === undefined) {
        break;
      }
      after = { userId: last.userId, officeId: last.officeId };
    }
  }
}

/**
 * J-notify.deadlines: the daily filing-deadline reminders at 30, 14, 7, 3 and 1 days, for declared
 * offices (the track the ballot line selects) and followed offices (the headline deadline), with a
 * push for both and the opted-in email for a declared office at 14 and 3 days. A day sources differ
 * on is named to nobody; a declared runner is told once that it is not settled. The dedupe key, one
 * per user, election, closing day and threshold, makes a late, repeated or caught-up run correct;
 * the log holds counts only.
 */
export const notifyDeadlines: JobDefinition<'notify.deadlines'> = {
  name: 'notify.deadlines',
  queue: QUEUE_OPTIONS['notify.deadlines'].queue,
  work: QUEUE_OPTIONS['notify.deadlines'].work,
  async handle(_payload, ctx) {
    const now = ctx.now();
    const today = localDateTimeIn(WINDOW_ZONE, now).date;
    const window = { from: addDays(today, -1), to: addDays(today, 31), today };
    const counts: RunCounts = { declaredPairs: 0, followedPairs: 0, inserted: 0, emails: 0 };
    await runDeclared(ctx, window, now, counts);
    await runFollowed(ctx, window, now, counts);
    // `emails` is a field name no log line may carry, so the count of email jobs is `emailJobs`.
    ctx.log.info('notify.deadlines.done', {
      declaredPairs: counts.declaredPairs,
      followedPairs: counts.followedPairs,
      inserted: counts.inserted,
      emailJobs: counts.emails,
    });
  },
};

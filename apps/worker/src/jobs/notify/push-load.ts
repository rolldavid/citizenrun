import {
  alertMoneyKey,
  alertVoteKey,
  currentDeadline,
  governmentEndSourceSql,
  loadReminderElections,
  officeZoneSql,
  personTakenDown,
  readAlertMoney,
  readAlertVotes,
  readMergedPeople,
  readStandingNews,
  reminderClosed,
  reminderUnsettled,
  secondsUntilClosed,
  targetSchemaFor,
} from '@citizenrun/db';
import type { AlertSwitches, AlertVote, Db, StandingNews } from '@citizenrun/db';
import {
  BRAND,
  displayPersonName,
  localDateTimeIn,
  SuspendedReasonSchema,
  usesGenericAlert,
} from '@citizenrun/shared';
import type { CandidacyNews, Logger, SuspendedReason } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { loadChatNames } from './push-chats.ts';
import { loadRuns } from './runs.ts';
import type { Run } from './runs.ts';
import { PUSH_DELIVERY } from '../../lib/push-text/delivery.ts';
import type {
  PushNewsSummary,
  NoticeSubjectType,
  PushOfficeFacts,
  PushRow,
  PushedNotice,
} from '../../lib/push-text/render.ts';

/** One stored notification row as J-notify.push reads it. */
export type StoredNotification = {
  id: string;
  type: string;
  actorId: string | null;
  target: unknown;
  groupKey: string | null;
};

type SocialType = 'like' | 'comment' | 'reply' | 'repost' | 'tag';

// What a row needs from current rows before it can be rendered, once its target parsed.
type Parsed =
  | {
      type: SocialType;
      id: string;
      actorId: string;
      postId: string;
      groupKey: string;
    }
  | { type: 'follow' | 'help_offer'; id: string; actorId: string; groupKey: string }
  | {
      type: 'claim_decision';
      id: string;
      claimId: string;
      personId: string;
      decision: 'approved' | 'rejected' | 'revoked';
    }
  | { type: 'report_outcome'; id: string; reportId: string; outcome: 'actioned' | 'dismissed' }
  | { type: 'public_declaration'; id: string; officeId: string; actorId: string }
  | {
      type: 'deadline_reminder';
      id: string;
      officeId: string;
      electionId: string;
      /** The recipient's own run the row was written for; null when they follow the office. */
      runId: string | null;
      /** The stored date and time; what is pushed is read from current rows. */
      closesOn: string;
      closesTime: string | null;
      /** The one row that says that the day is not settled. */
      unsettled: boolean;
    }
  | { type: 'deadline_changed' | 'government_ends'; id: string; officeId: string; runId: string }
  | { type: 'new_filing'; id: string; officeId: string; personId: string }
  | {
      type: 'candidacy_changed';
      id: string;
      officeId: string;
      personId: string;
      news: CandidacyNews;
    }
  | { type: 'claim_prompt'; id: string; officeId: string; personId: string }
  | { type: 'new_registration'; id: string; officeId: string; personId: string }
  | {
      type: 'new_vote';
      id: string;
      officeId: string;
      personId: string;
      voteDate: string;
      rollCallCount: number;
      issueIds: readonly string[];
      headlineRollCallId: string;
    }
  | {
      type: 'new_money';
      id: string;
      officeId: string;
      personId: string;
      scope: string;
      cycle: number;
    }
  | {
      type: 'result_certified';
      id: string;
      officeId: string;
      electionDate: string;
      summary: PushNewsSummary | null;
    }
  | {
      type: 'holder_changed';
      id: string;
      officeId: string;
      personId: string;
      moreCount: number;
      summary: PushNewsSummary | null;
    }
  | {
      type: 'account_notice';
      id: string;
      notice: PushedNotice;
      subjectType: NoticeSubjectType;
      /** The subject person of a links notice, whose name and slug the push reads. */
      personId: string | null;
      /** The room a message was removed in. */
      roomId: string | null;
    }
  | { type: 'group_invited'; id: string; actorId: string; invitationId: string }
  | { type: 'room_reply'; id: string; actorId: string; roomId: string };

// The notices that are pushed.
const PUSHED_NOTICES: ReadonlySet<string> = new Set<PushedNotice>([
  'export_ready',
  'suspended',
  'restored',
  'content_removed',
  'post_failed',
  'profile_reset',
  'links_approved',
  'links_rejected',
  'chat_removed',
  'chat_read_only',
  'way_in_added',
  'way_in_requested',
  'way_in_removed',
  'way_in_not_added',
]);

// The notices that name the address to write to, and so go nowhere without one.
const NAMES_SUPPORT: ReadonlySet<PushedNotice> = new Set<PushedNotice>([
  'suspended',
  'chat_removed',
  'chat_read_only',
]);

// The two notices that name their subject person.
function isLinksNotice(notice: PushedNotice): boolean {
  return notice === 'links_approved' || notice === 'links_rejected';
}

function isPushedNotice(notice: string): notice is PushedNotice {
  return PUSHED_NOTICES.has(notice);
}

/** What a push says of a row for many offices; one office left is told as itself. */
function summaryOf({ officeCount, officeIds }: StandingNews): PushNewsSummary | null {
  return officeCount > 1 ? { officeCount, officeIds } : null;
}

// The row's target read with its type's one schema (D-432); null when it fails, or when the row
// cannot be pushed (an actor or a group missing, a links notice whose subject is not a person).
function parseRow(row: StoredNotification): Parsed | null {
  switch (row.type) {
    case 'like':
    case 'tag': {
      const target = targetSchemaFor(row.type).safeParse(row.target);
      return target.success && row.actorId !== null && row.groupKey !== null
        ? {
            type: row.type,
            id: row.id,
            actorId: row.actorId,
            postId: target.data.id,
            groupKey: row.groupKey,
          }
        : null;
    }
    case 'repost': {
      // The post a repost row links to is the original.
      const target = targetSchemaFor('repost').safeParse(row.target);
      return target.success && row.actorId !== null && row.groupKey !== null
        ? {
            type: 'repost',
            id: row.id,
            actorId: row.actorId,
            postId: target.data.id,
            groupKey: row.groupKey,
          }
        : null;
    }
    case 'comment':
    case 'reply': {
      const target = targetSchemaFor(row.type).safeParse(row.target);
      return target.success && row.actorId !== null && row.groupKey !== null
        ? {
            type: row.type,
            id: row.id,
            actorId: row.actorId,
            postId: target.data.post_id,
            groupKey: row.groupKey,
          }
        : null;
    }
    case 'follow':
    case 'help_offer': {
      const target = targetSchemaFor(row.type).safeParse(row.target);
      return target.success && row.actorId !== null && row.groupKey !== null
        ? { type: row.type, id: row.id, actorId: row.actorId, groupKey: row.groupKey }
        : null;
    }
    case 'group_invited': {
      const target = targetSchemaFor(row.type).safeParse(row.target);
      return target.success && row.actorId !== null
        ? { type: row.type, id: row.id, actorId: row.actorId, invitationId: target.data.id }
        : null;
    }
    case 'room_reply': {
      const target = targetSchemaFor(row.type).safeParse(row.target);
      return target.success && row.actorId !== null
        ? { type: row.type, id: row.id, actorId: row.actorId, roomId: target.data.room_id }
        : null;
    }
    case 'claim_decision': {
      const target = targetSchemaFor('claim_decision').safeParse(row.target);
      return target.success
        ? {
            type: 'claim_decision',
            id: row.id,
            claimId: target.data.id,
            personId: target.data.person_id,
            decision: target.data.decision,
          }
        : null;
    }
    case 'report_outcome': {
      const target = targetSchemaFor('report_outcome').safeParse(row.target);
      return target.success
        ? {
            type: 'report_outcome',
            id: row.id,
            reportId: target.data.id,
            outcome: target.data.outcome,
          }
        : null;
    }
    case 'public_declaration': {
      const target = targetSchemaFor('public_declaration').safeParse(row.target);
      return target.success && row.actorId !== null
        ? { type: row.type, id: row.id, officeId: target.data.office_id, actorId: row.actorId }
        : null;
    }
    case 'deadline_reminder': {
      const target = targetSchemaFor('deadline_reminder').safeParse(row.target);
      return target.success
        ? {
            type: row.type,
            id: row.id,
            officeId: target.data.office_id,
            electionId: target.data.id,
            runId: target.data.declaration_id,
            closesOn: target.data.closes_on,
            closesTime: target.data.closes_time,
            unsettled: target.data.unsettled === true,
          }
        : null;
    }
    case 'deadline_changed': {
      const target = targetSchemaFor('deadline_changed').safeParse(row.target);
      return target.success
        ? {
            type: row.type,
            id: row.id,
            officeId: target.data.office_id,
            runId: target.data.declaration_id,
          }
        : null;
    }
    case 'government_ends': {
      const target = targetSchemaFor('government_ends').safeParse(row.target);
      return target.success
        ? { type: row.type, id: row.id, officeId: target.data.office_id, runId: target.data.id }
        : null;
    }
    case 'new_filing': {
      const target = targetSchemaFor('new_filing').safeParse(row.target);
      return target.success
        ? {
            type: 'new_filing',
            id: row.id,
            officeId: target.data.id,
            personId: target.data.person_id,
          }
        : null;
    }
    case 'candidacy_changed': {
      const target = targetSchemaFor('candidacy_changed').safeParse(row.target);
      return target.success
        ? {
            type: 'candidacy_changed',
            id: row.id,
            officeId: target.data.office_id,
            personId: target.data.person_id,
            news: target.data.news,
          }
        : null;
    }
    case 'claim_prompt': {
      const target = targetSchemaFor('claim_prompt').safeParse(row.target);
      return target.success
        ? {
            type: 'claim_prompt',
            id: row.id,
            officeId: target.data.office_id,
            personId: target.data.id,
          }
        : null;
    }
    case 'new_registration': {
      const target = targetSchemaFor('new_registration').safeParse(row.target);
      return target.success
        ? {
            type: 'new_registration',
            id: row.id,
            officeId: target.data.office_id,
            personId: target.data.person_id,
          }
        : null;
    }
    case 'new_vote': {
      const target = targetSchemaFor('new_vote').safeParse(row.target);
      return target.success
        ? {
            type: 'new_vote',
            id: row.id,
            officeId: target.data.id,
            personId: target.data.person_id,
            voteDate: target.data.vote_date,
            rollCallCount: target.data.roll_call_count,
            issueIds: target.data.issue_ids,
            headlineRollCallId: target.data.headline_roll_call_id,
          }
        : null;
    }
    case 'new_money': {
      const target = targetSchemaFor('new_money').safeParse(row.target);
      return target.success
        ? {
            type: 'new_money',
            id: row.id,
            officeId: target.data.id,
            personId: target.data.person_id,
            scope: target.data.scope,
            cycle: target.data.cycle,
          }
        : null;
    }
    case 'result_certified': {
      const target = targetSchemaFor('result_certified').safeParse(row.target);
      return target.success
        ? {
            type: 'result_certified',
            id: row.id,
            officeId: target.data.id,
            electionDate: target.data.election_date,
            summary: null,
          }
        : null;
    }
    case 'holder_changed': {
      const target = targetSchemaFor('holder_changed').safeParse(row.target);
      return target.success
        ? {
            type: 'holder_changed',
            id: row.id,
            officeId: target.data.id,
            personId: target.data.person_id,
            moreCount: target.data.more_count,
            summary: null,
          }
        : null;
    }
    case 'account_notice': {
      const target = targetSchemaFor('account_notice').safeParse(row.target);
      if (!target.success || !isPushedNotice(target.data.notice)) {
        return null;
      }
      const { notice, subject_type: subjectType, subject_id: subjectId } = target.data;
      if (isLinksNotice(notice)) {
        return subjectType === 'person'
          ? {
              type: 'account_notice',
              id: row.id,
              notice,
              subjectType,
              personId: subjectId,
              roomId: null,
            }
          : null;
      }
      const roomId = notice === 'content_removed' && subjectType === 'room' ? subjectId : null;
      return { type: 'account_notice', id: row.id, notice, subjectType, personId: null, roomId };
    }
    default:
      return null;
  }
}

async function loadOffices(
  db: Db,
  officeIds: readonly string[],
): Promise<Map<string, PushOfficeFacts>> {
  if (officeIds.length === 0) {
    return new Map();
  }
  const rows = await db.execute<PushOfficeFacts>(
    sql`select o.id, o.slug, o.title, ${officeZoneSql('j')} as timezone
        from offices o join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = any(${sql.param(officeIds)}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

// The last day of the governments of the offices, each only while a source states it.
async function loadEndDays(db: Db, officeIds: readonly string[]): Promise<Map<string, string>> {
  if (officeIds.length === 0) {
    return new Map();
  }
  // index: offices_pkey; jurisdictions_pkey
  const rows = await db.execute<{ id: string; ends_on: string }>(
    sql`select o.id, j.ended_on::text as ends_on
        from offices o join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = any(${sql.param(officeIds)}::uuid[])
          and (${governmentEndSourceSql('j')}) is not null`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.ends_on]));
}

type PersonFacts = { slug: string; name: string };

// The named people's current slugs and names, read when sending; index people_pkey.
async function loadPeople(db: Db, personIds: readonly string[]): Promise<Map<string, PersonFacts>> {
  if (personIds.length === 0) {
    return new Map();
  }
  const rows = await db.execute<{ id: string; slug: string; name: string }>(
    sql`select id, slug, name from people
        where id = any(${sql.param(personIds)}::uuid[]) and not ${personTakenDown(sql`people.id`)}`,
    'objects',
  );
  return new Map(
    rows.map((row) => [row.id, { slug: row.slug, name: displayPersonName(row.name) }]),
  );
}

// With no flag reader a switch reads as off, so no vote and no total is sent.
const SWITCHES_OFF: AlertSwitches = { isOn: () => Promise.resolve(false) };

// The names of the issues the shown `new_vote` rows carry; index issues_pkey.
async function loadIssueNames(
  db: Db,
  parsed: readonly Parsed[],
  votes: ReadonlyMap<string, AlertVote>,
): Promise<Map<string, string>> {
  const issueIds = [
    ...new Set(parsed.flatMap((row) => (row.type === 'new_vote' ? row.issueIds : []))),
  ];
  if (issueIds.length === 0 || votes.size === 0) {
    return new Map();
  }
  const issues = await db.execute<{ id: string; name: string }>(
    sql`select id, name from issues where id = any(${sql.param(issueIds)}::text[])`,
    'objects',
  );
  return new Map(issues.map((issue) => [issue.id, issue.name]));
}

async function loadHandles(db: Db, actorIds: readonly string[]): Promise<Map<string, string>> {
  if (actorIds.length === 0) {
    return new Map();
  }
  const rows = await db.execute<{ id: string; handle: string | null }>(
    sql`select id, handle from users where id = any(${sql.param(actorIds)}::uuid[])`,
    'objects',
  );
  const handles = new Map<string, string>();
  for (const row of rows) {
    if (row.handle !== null) {
      handles.set(row.id, row.handle);
    }
  }
  return handles;
}

// The brand's support address, read from the brand module; null until the owner gives it.
function supportAddress(): string | null {
  return BRAND.contacts.supportEmail;
}

// The recipient's suspension reason, read at send time; index users_pkey.
async function loadSuspendedReason(db: Db, recipientId: string): Promise<SuspendedReason | null> {
  const [row] = await db.execute<{ suspended_reason: string | null }>(
    sql`select suspended_reason from users where id = ${recipientId}::uuid`,
    'objects',
  );
  const reason = SuspendedReasonSchema.safeParse(row?.suspended_reason);
  return reason.success ? reason.data : null;
}

// The types that go to the runners of an office with no word of the run in the row. A prompt goes to
// runners alone, the others to the followers too.
const RUNNER_TYPES: ReadonlySet<string> = new Set<Parsed['type']>([
  'claim_prompt',
  'new_filing',
  'new_registration',
  'candidacy_changed',
  'public_declaration',
]);

/** Whether the recipient follows the office of a row, or the person of news that followers of a person hear. */
type Follows = (row: Parsed) => boolean;

// The types that go to the followers of the person too, while the switch is on (D-1180).
const PERSON_TYPES: ReadonlySet<string> = new Set<Parsed['type']>([
  'new_filing',
  'new_registration',
  'candidacy_changed',
]);

// Read for the types that word a count by it, and for an office whose run has ended.
async function loadFollows(
  db: Db,
  recipientId: string,
  parsed: readonly Parsed[],
  { runs, switches }: { runs: readonly Run[]; switches: AlertSwitches },
): Promise<{ office: (officeId: string) => boolean; any: Follows }> {
  const ended = new Set(runs.filter((run) => !run.open).map((run) => run.officeId));
  const offices = [
    ...new Set(
      parsed.flatMap((row) =>
        'officeId' in row &&
        (PERSON_TYPES.has(row.type) || (RUNNER_TYPES.has(row.type) && ended.has(row.officeId)))
          ? [row.officeId]
          : [],
      ),
    ),
  ];
  const wanted = parsed.flatMap((row) =>
    PERSON_TYPES.has(row.type) && 'personId' in row && row.personId !== null ? [row.personId] : [],
  );
  const people =
    wanted.length > 0 && (await switches.isOn('activity_reader_on'))
      ? await readMergedPeople(db, wanted)
      : new Map<string, string[]>();
  const targets = [...offices, ...[...people.values()].flat()];
  if (targets.length === 0) {
    return { office: () => false, any: () => false };
  }
  // index: follows_pkey
  const rows = await db.execute<{ target_type: string; id: string }>(
    sql`select f.target_type, f.target_id as id from follows f
        where f.follower_id = ${recipientId}::uuid and f.target_type in ('office', 'person')
          and f.target_id = any(${sql.param(targets)}::uuid[])`,
    'objects',
  );
  const followed = new Set(rows.map((row) => `${row.target_type}:${row.id}`));
  const office = (officeId: string): boolean => followed.has(`office:${officeId}`);
  return {
    office,
    any: (row) =>
      ('officeId' in row && office(row.officeId)) ||
      (PERSON_TYPES.has(row.type) &&
        'personId' in row &&
        row.personId !== null &&
        (people.get(row.personId) ?? []).some((id) => followed.has(`person:${id}`))),
  };
}

/**
 * The rows of RUNNER_TYPES that lost their reason: the run that was open when the row was written
 * has ended, and, but for a prompt, the recipient follows neither the office nor the person it tells
 * of (`follows`). A later run for the office does not take its place. Asked only of an office with an
 * ended run, or a prompt with none.
 */
async function loadLapsed(
  db: Db,
  recipientId: string,
  parsed: readonly Parsed[],
  runs: readonly Run[],
  follows: Follows,
): Promise<ReadonlySet<string>> {
  const asked = parsed.flatMap((row) => {
    if (!RUNNER_TYPES.has(row.type) || !('officeId' in row)) {
      return [];
    }
    const prompt = row.type === 'claim_prompt';
    const own = runs.filter((run) => run.officeId === row.officeId);
    const doubtful = own.some((run) => !run.open) || (prompt && own.length === 0);
    const followed = !prompt && follows(row);
    return doubtful && !followed ? [{ id: row.id, officeId: row.officeId }] : [];
  });
  if (asked.length === 0) {
    return new Set();
  }
  // index: notifications_pkey; declarations_one_open
  const rows = await db.execute<{ id: string }>(
    sql`select a.id
        from unnest(${sql.param(asked.map((row) => row.id))}::uuid[],
                    ${sql.param(asked.map((row) => row.officeId))}::uuid[]) as a(id, office_id)
        left join notifications n on n.id = a.id
        where not exists (select 1 from declarations d
                          where d.user_id = ${recipientId}::uuid and d.office_id = a.office_id
                            and d.ended_at is null and d.created_at <= n.created_at)`,
    'objects',
  );
  return new Set(rows.map((row) => row.id));
}

/**
 * The render input for rows of one recipient, newest first: a fixed number of queries for the
 * whole set, whatever its size and types. Rows whose target fails its schema, whose office is gone,
 * whose actor has no handle or whose deadline or last day no row states any more are left out; a
 * target that fails logs `notify.push.target_invalid` with the row's id, and an unknown deadline
 * `notify.push.skipped` `deadline_unknown`. `now` tells which filing tracks have closed. A
 * suspension notice while the support address is not known is left out with `notify.push.skipped`
 * `no_support_email`: its sentence names that address. A row about the recipient's own run is left
 * out with `declaration_ended` unless that very run is open, and takes its privacy as it is now
 * (INV-46); any other row takes that of the open run, else of the newest ended one (D-1172). A
 * reminder whose deadline closed at the office is left out with `deadline_passed`.
 */
export async function loadPushRows(
  db: Db,
  recipientId: string,
  rows: readonly StoredNotification[],
  log: Logger,
  now: Date,
  flags: AlertSwitches | null = null,
): Promise<PushRow[]> {
  const standing = await readStandingNews(db, rows);
  const parsed: Parsed[] = [];
  for (const row of [...rows].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))) {
    const news = standing.get(row.id);
    const read = parseRow(news === undefined ? row : { ...row, target: news.target });
    if (read === null) {
      log.warn('notify.push.target_invalid', { notificationId: row.id });
    } else {
      parsed.push(
        news !== undefined && 'summary' in read ? { ...read, summary: summaryOf(news) } : read,
      );
    }
  }
  const officeIds = [
    ...new Set(parsed.flatMap((row) => ('officeId' in row ? [row.officeId] : []))),
  ];
  const actorIds = [...new Set(parsed.flatMap((row) => ('actorId' in row ? [row.actorId] : [])))];
  const suspension = parsed.some(
    (row) => row.type === 'account_notice' && row.notice === 'suspended',
  );
  const personIds = [
    ...new Set(
      parsed.flatMap((row) => ('personId' in row && row.personId !== null ? [row.personId] : [])),
    ),
  ];
  const electionIds = [
    ...new Set(parsed.flatMap((row) => (row.type === 'deadline_reminder' ? [row.electionId] : []))),
  ];
  const endingOfficeIds = [
    ...new Set(parsed.flatMap((row) => (row.type === 'government_ends' ? [row.officeId] : []))),
  ];
  const voteRefs = parsed.flatMap((row) =>
    row.type === 'new_vote' ? [{ rollCallId: row.headlineRollCallId, personId: row.personId }] : [],
  );
  const moneyRefs = parsed.flatMap((row) =>
    row.type === 'new_money'
      ? [{ personId: row.personId, scope: row.scope, cycle: row.cycle }]
      : [],
  );
  const asked = {
    roomIds: parsed.flatMap((row) => (row.type === 'room_reply' ? [row.roomId] : [])),
    noticeRoomIds: parsed.flatMap((row) =>
      row.type === 'account_notice' && row.roomId !== null ? [row.roomId] : [],
    ),
    invitationIds: parsed.flatMap((row) =>
      row.type === 'group_invited' ? [row.invitationId] : [],
    ),
  };
  const switches = flags ?? SWITCHES_OFF;
  const [
    offices,
    handles,
    runs,
    suspendedReason,
    people,
    votes,
    totals,
    elections,
    endDays,
    chats,
  ] = await Promise.all([
    loadOffices(db, officeIds),
    loadHandles(db, actorIds),
    loadRuns(db, recipientId, officeIds),
    suspension ? loadSuspendedReason(db, recipientId) : Promise.resolve(null),
    loadPeople(db, personIds),
    readAlertVotes(db, voteRefs, switches),
    readAlertMoney(db, moneyRefs, switches),
    loadReminderElections(db, electionIds),
    loadEndDays(db, endingOfficeIds),
    loadChatNames(db, recipientId, asked, now),
  ]);

  const [issueNames, follows] = await Promise.all([
    loadIssueNames(db, parsed, votes),
    loadFollows(db, recipientId, parsed, { runs, switches }),
  ]);
  const lapsed = await loadLapsed(db, recipientId, parsed, runs, follows.any);
  // At most one run for an office is open (declarations_one_open).
  const openRuns = new Map(runs.filter((run) => run.open).map((run) => [run.officeId, run]));
  const newestRuns = new Map([...runs].reverse().map((run) => [run.officeId, run]));
  const supportEmail = supportAddress();
  const out: PushRow[] = [];
  for (const row of parsed) {
    switch (row.type) {
      case 'like':
      case 'comment':
      case 'reply':
      case 'repost':
      case 'tag':
      case 'follow':
      case 'help_offer': {
        const actorHandle = handles.get(row.actorId);
        if (actorHandle !== undefined) {
          out.push({ ...row, actorHandle });
        }
        continue;
      }
      case 'group_invited': {
        const actorHandle = handles.get(row.actorId);
        if (actorHandle !== undefined) {
          out.push({
            ...row,
            actorHandle,
            groupName: chats.invitations.get(row.invitationId) ?? null,
          });
        }
        continue;
      }
      case 'room_reply': {
        const actorHandle = handles.get(row.actorId);
        const { roomId, ...rest } = row;
        const room = chats.rooms.get(roomId);
        if (actorHandle !== undefined && room !== undefined) {
          out.push({ ...rest, actorHandle, room });
        }
        continue;
      }
      case 'report_outcome':
        out.push(row);
        continue;
      case 'claim_decision': {
        // A person gone since the row was written leaves the row unpushed.
        const person = people.get(row.personId);
        if (person !== undefined) {
          out.push({
            type: row.type,
            id: row.id,
            claimId: row.claimId,
            decision: row.decision,
            person,
          });
        }
        continue;
      }
      case 'account_notice': {
        if (NAMES_SUPPORT.has(row.notice) && supportEmail === null) {
          log.info('notify.push.skipped', { reason: 'no_support_email' });
          continue;
        }
        const person = row.personId === null ? null : (people.get(row.personId) ?? null);
        if (row.personId !== null && person === null) {
          continue;
        }
        out.push({
          type: row.type,
          id: row.id,
          notice: row.notice,
          subjectType: row.subjectType,
          suspendedReason: row.notice === 'suspended' ? suspendedReason : null,
          person,
          roomName: row.roomId === null ? null : (chats.noticeRooms.get(row.roomId) ?? null),
        });
        continue;
      }
      case 'public_declaration':
      case 'deadline_reminder':
      case 'deadline_changed':
      case 'government_ends':
      case 'new_filing':
      case 'candidacy_changed':
      case 'claim_prompt':
      case 'new_registration':
      case 'new_vote':
      case 'new_money':
      case 'result_certified':
      case 'holder_changed':
        break;
    }
    const office = offices.get(row.officeId);
    if (office === undefined) {
      continue;
    }
    const declaration = openRuns.get(row.officeId) ?? null;
    // The very run the row was written for; a newer one for the office does not stand in for it.
    const ofRun = 'runId' in row ? row.runId : null;
    if ((ofRun !== null && declaration?.id !== ofRun) || lapsed.has(row.id)) {
      log.info('notify.push.skipped', { reason: 'declaration_ended' });
      continue;
    }
    // With no run open the newest ended one still decides: its privacy outlasts it (D-1172).
    const ruling = declaration ?? newestRuns.get(row.officeId) ?? null;
    const generic = usesGenericAlert(ruling);
    const declared = declaration !== null;
    const byOffice = ruling !== null || follows.office(row.officeId);
    switch (row.type) {
      case 'public_declaration': {
        const actorHandle = handles.get(row.actorId);
        if (actorHandle !== undefined) {
          out.push({
            type: row.type,
            id: row.id,
            actorId: row.actorId,
            actorHandle,
            office,
            declared,
            generic,
          });
        }
        break;
      }
      case 'deadline_reminder': {
        const today = localDateTimeIn(office.timezone, now).date;
        const election = elections.get(row.electionId);
        // Once the day is settled the reminders of that day take the place of this one.
        const deadline = !row.unsettled
          ? currentDeadline(election, row, declaration, today)
          : reminderUnsettled(election, row.closesOn, declaration, today)
            ? row
            : null;
        if (deadline === null) {
          log.info('notify.push.skipped', { reason: 'deadline_unknown' });
          break;
        }
        if (reminderClosed(deadline, office.timezone, now)) {
          log.info('notify.push.skipped', { reason: 'deadline_passed' });
          break;
        }
        out.push({
          type: row.type,
          id: row.id,
          electionId: row.electionId,
          runId: ruling?.id ?? null,
          closesOn: deadline.closesOn,
          unsettled: row.unsettled,
          secondsLeft: secondsUntilClosed(
            deadline,
            office.timezone,
            now,
            PUSH_DELIVERY.deadline_reminder.ttl,
          ),
          office,
          declared,
          generic,
        });
        break;
      }
      case 'deadline_changed':
        out.push({ type: row.type, id: row.id, runId: row.runId, office, generic });
        break;
      case 'government_ends': {
        // Missing when no source states the day any more.
        const endsOn = endDays.get(row.officeId);
        if (endsOn === undefined) {
          log.info('notify.push.skipped', { reason: 'end_day_unknown' });
          break;
        }
        out.push({ type: row.type, id: row.id, runId: row.runId, endsOn, office, generic });
        break;
      }
      case 'new_filing': {
        const person = people.get(row.personId);
        if (person !== undefined) {
          out.push({
            type: row.type,
            id: row.id,
            office,
            personSlug: person.slug,
            personName: person.name,
            declared,
            generic,
            byOffice,
          });
        }
        break;
      }
      case 'candidacy_changed': {
        const person = people.get(row.personId);
        if (person !== undefined) {
          out.push({
            type: row.type,
            id: row.id,
            office,
            personSlug: person.slug,
            personName: person.name,
            news: row.news,
            declared,
            generic,
            byOffice,
          });
        }
        break;
      }
      case 'claim_prompt': {
        const person = people.get(row.personId);
        if (person !== undefined) {
          out.push({
            type: row.type,
            id: row.id,
            office,
            personSlug: person.slug,
            generic,
          });
        }
        break;
      }
      case 'new_registration': {
        const person = people.get(row.personId);
        if (person !== undefined) {
          out.push({
            type: row.type,
            id: row.id,
            office,
            personSlug: person.slug,
            personName: person.name,
            declared,
            generic,
          });
        }
        break;
      }
      case 'new_vote': {
        // A private declaration on the office keeps the vote off the lock screen: the
        // row stays in Activity and is not pushed.
        const person = people.get(row.personId);
        const vote = votes.get(
          alertVoteKey({ rollCallId: row.headlineRollCallId, personId: row.personId }),
        );
        if (person !== undefined && vote !== undefined && !generic) {
          out.push({
            type: row.type,
            id: row.id,
            office,
            personId: row.personId,
            personSlug: person.slug,
            personName: person.name,
            voteDate: row.voteDate,
            rollCallCount: row.rollCallCount,
            issueNames: row.issueIds.flatMap((issue) => {
              const name = issueNames.get(issue);
              return name === undefined ? [] : [name];
            }),
            vote: {
              option: vote.option,
              measureIdentifier: vote.measureIdentifier,
              measureTitle: vote.measureTitle,
            },
          });
        }
        break;
      }
      case 'new_money': {
        const person = people.get(row.personId);
        const total = totals.get(alertMoneyKey(row));
        if (person !== undefined && total !== undefined && !generic) {
          out.push({
            type: row.type,
            id: row.id,
            office,
            personId: row.personId,
            personSlug: person.slug,
            personName: person.name,
            totalReceiptsCents: total.totalReceiptsCents,
            cycle: row.cycle,
            asOf: total.asOf,
            before: total.before,
          });
        }
        break;
      }
      // As the two above: news of an office with a private declaration stays off the lock screen. A
      // row for many offices names none.
      case 'result_certified':
        if (!generic || row.summary !== null) {
          out.push({
            type: row.type,
            id: row.id,
            office,
            electionDate: row.electionDate,
            summary: row.summary,
          });
        }
        break;
      case 'holder_changed': {
        const person = people.get(row.personId);
        if (person !== undefined && (!generic || row.summary !== null)) {
          out.push({
            type: row.type,
            id: row.id,
            office,
            personName: person.name,
            moreCount: row.moreCount,
            summary: row.summary,
          });
        }
        break;
      }
    }
  }
  return out;
}

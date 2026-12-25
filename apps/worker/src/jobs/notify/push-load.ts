import {
  governmentEndSourceSql,
  periodLinkWithdrawnSql,
  personTakenDown,
  targetSchemaFor,
} from '@citizenrun/db';
import type { Db, FlagReader } from '@citizenrun/db';
import {
  BRAND,
  displayPersonName,
  localDateTimeIn,
  SuspendedReasonSchema,
  usesGenericAlert,
} from '@citizenrun/shared';
import type { Logger, SuspendedReason } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type {
  NoticeSubjectType,
  PushOfficeFacts,
  PushRow,
  PushVote,
  PushedNotice,
} from '../../lib/push-text/render.ts';
import { currentDeadline, loadReminderElections } from './reminder-deadline.ts';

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
      /** The stored date and time; what is pushed is read from current rows. */
      closesOn: string;
      closesTime: string | null;
    }
  | { type: 'deadline_changed' | 'government_ends'; id: string; officeId: string }
  | { type: 'new_filing'; id: string; officeId: string; personId: string }
  | { type: 'claim_prompt'; id: string; officeId: string; personId: string; candidacyId: string }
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
      type: 'account_notice';
      id: string;
      notice: PushedNotice;
      subjectType: NoticeSubjectType;
      /** The subject person of a links notice, whose name and slug the push reads. */
      personId: string | null;
    };

type OpenDeclaration = { isPublic: boolean; nameInAlerts: boolean; ballotLine: string | null };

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
]);

// The two notices that name their subject person.
function isLinksNotice(notice: PushedNotice): boolean {
  return notice === 'links_approved' || notice === 'links_rejected';
}

function isPushedNotice(notice: string): notice is PushedNotice {
  return PUSHED_NOTICES.has(notice);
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
            closesOn: target.data.closes_on,
            closesTime: target.data.closes_time,
          }
        : null;
    }
    case 'deadline_changed':
    case 'government_ends': {
      const target = targetSchemaFor(row.type).safeParse(row.target);
      return target.success
        ? { type: row.type, id: row.id, officeId: target.data.office_id }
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
    case 'claim_prompt': {
      const target = targetSchemaFor('claim_prompt').safeParse(row.target);
      return target.success
        ? {
            type: 'claim_prompt',
            id: row.id,
            officeId: target.data.office_id,
            personId: target.data.id,
            candidacyId: target.data.candidacy_id,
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
    case 'account_notice': {
      const target = targetSchemaFor('account_notice').safeParse(row.target);
      if (!target.success || !isPushedNotice(target.data.notice)) {
        return null;
      }
      const { notice, subject_type: subjectType, subject_id: subjectId } = target.data;
      if (isLinksNotice(notice)) {
        return subjectType === 'person'
          ? { type: 'account_notice', id: row.id, notice, subjectType, personId: subjectId }
          : null;
      }
      return { type: 'account_notice', id: row.id, notice, subjectType, personId: null };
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
    sql`select o.id, o.slug, o.title, j.timezone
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

/** No active hold and no active withdrawal on the target (L-record-hold). */
function notHeld(targetType: string, targetKey: SQL): SQL {
  return sql`not exists (
      select 1 from record_holds h
      where h.status = 'active' and h.target_type = ${targetType} and h.target_key = ${targetKey})
    and not exists (
      select 1 from record_overrides o
      where o.status = 'active' and o.target_type = ${targetType} and o.action = 'withdraw'
        and o.target_key = ${targetKey})`;
}

function voteKey(rollCallId: string, personId: string): string {
  return `${rollCallId}|${personId}`;
}

function moneyKey(personId: string, scope: string, cycle: number): string {
  return `${personId}|${scope}|${String(cycle)}`;
}

type VoteFacts = { facts: Map<string, PushVote>; issueNames: Map<string, string> };

const NO_VOTES: VoteFacts = { facts: new Map(), issueNames: new Map() };

// Whether a switch is on; with no flag reader a switch reads as off, so nothing is sent.
async function switchOn(
  flags: FlagReader | null,
  key: 'records_on' | 'funding_on',
): Promise<boolean> {
  return flags === null ? false : flags.isOn(key);
}

/**
 * The headline votes of the `new_vote` rows, read when sending under the switch, the body's stage,
 * the scope's lists and the holds in force: a vote held or withdrawn since the row was written, or
 * whose measure's label is, is absent, so its row is not pushed (D-414 rule 11). With the issue
 * names of the rows. The alert's marked statement (INV-85); no statement without such a row.
 */
async function loadVoteFacts(
  db: Db,
  parsed: readonly Parsed[],
  flags: FlagReader | null,
): Promise<VoteFacts> {
  const rows = parsed.flatMap((row) => (row.type === 'new_vote' ? [row] : []));
  if (rows.length === 0 || !(await switchOn(flags, 'records_on'))) {
    return NO_VOTES;
  }
  const rollCalls = rows.map((row) => row.headlineRollCallId);
  const persons = rows.map((row) => row.personId);
  const issueIds = [...new Set(rows.flatMap((row) => row.issueIds))];
  // index: roll_calls_pkey, member_votes_pkey, record_holds_one_target, record_overrides_one_target
  const [found, issues] = await Promise.all([
    db.execute<{
      roll_call_id: string;
      person_id: string;
      option: string;
      identifier: string;
      title: string;
    }>(
      sql`/* alert-new-vote */
          select rc.id as roll_call_id, mv.person_id, mv.option, m.identifier, m.title
          from unnest(${sql.param(rollCalls)}::uuid[], ${sql.param(persons)}::uuid[]) as w(rc, person)
          join roll_calls rc on rc.id = w.rc
          join record_bodies b on b.id = rc.body_id and b.stage <> 'off' and b.retired_at is null
          join record_scope_rules sr on sr.scope = b.scope and sr.lists = 'on'
          join measures m on m.id = rc.measure_id
          join member_votes mv on mv.roll_call_id = rc.id and mv.person_id = w.person
          join people p on p.id = mv.person_id
          where ${notHeld('member_vote', sql`rc.source_key || '|' || p.source_key`)}
            and ${notHeld('measure_label', sql`m.source_key`)}`,
      'objects',
    ),
    issueIds.length === 0
      ? Promise.resolve([])
      : db.execute<{ id: string; name: string }>(
          sql`select id, name from issues where id = any(${sql.param(issueIds)}::text[])`,
          'objects',
        ),
  ]);
  return {
    facts: new Map(
      found.map((row) => [
        voteKey(row.roll_call_id, row.person_id),
        { option: row.option, measureIdentifier: row.identifier, measureTitle: row.title },
      ]),
    ),
    issueNames: new Map(issues.map((issue) => [issue.id, issue.name])),
  };
}

type MoneyFacts = { totalReceiptsCents: number; asOf: string };

/**
 * The cycle totals of the `new_money` rows, read when sending under the funding switch, the scope's
 * loaded cycles and the holds and overrides in force: a total that is no longer covered, whose
 * person's finance link is held, or whose period's link is withdrawn, is absent, so its row is not
 * pushed. The as-of date is the period's
 * `through`, else the day the total was checked. The alert's marked statement (INV-85).
 */
async function loadMoneyFacts(
  db: Db,
  parsed: readonly Parsed[],
  flags: FlagReader | null,
): Promise<Map<string, MoneyFacts>> {
  const rows = parsed.flatMap((row) => (row.type === 'new_money' ? [row] : []));
  if (rows.length === 0 || !(await switchOn(flags, 'funding_on'))) {
    return new Map();
  }
  // index: money_person_cycles_person_key, money_scopes_scope_key, record_holds_active_person,
  // finance_filer_links_person, record_overrides_one_target
  const found = await db.execute<{
    person_id: string;
    scope: string;
    cycle: number;
    total: number | string;
    as_of: string;
  }>(
    sql`/* alert-new-money */
        select pc.person_id, pc.scope, pc.cycle, pc.total_receipts_cents::float8 as total,
               coalesce(pc.through, (pc.checked_at at time zone 'UTC')::date)::text as as_of
        from unnest(${sql.param(rows.map((row) => row.personId))}::uuid[],
                    ${sql.param(rows.map((row) => row.scope))}::text[],
                    ${sql.param(rows.map((row) => row.cycle))}::int[]) as w(person, scope, cycle)
        join money_person_cycles pc on pc.person_id = w.person and pc.scope = w.scope
                                   and pc.cycle = w.cycle and pc.coverage = 'covered'
                                   and pc.total_receipts_cents is not null
        join money_scopes ms on ms.scope = pc.scope and cardinality(ms.cycles) > 0
        where not exists (
          select 1 from record_holds h
          where h.status = 'active' and h.target_type = 'finance_link'
            and h.person_id = pc.person_id)
          and not ${periodLinkWithdrawnSql('pc')}`,
    'objects',
  );
  return new Map(
    found.map((row) => [
      moneyKey(row.person_id, row.scope, row.cycle),
      { totalReceiptsCents: Number(row.total), asOf: row.as_of },
    ]),
  );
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

// The recipient's open declarations on the offices; index declarations_one_open.
async function loadOpenDeclarations(
  db: Db,
  recipientId: string,
  officeIds: readonly string[],
): Promise<Map<string, OpenDeclaration>> {
  if (officeIds.length === 0) {
    return new Map();
  }
  const rows = await db.execute<{
    office_id: string;
    is_public: boolean;
    name_in_alerts: boolean;
    ballot_line: string | null;
  }>(
    sql`select office_id, is_public, name_in_alerts, ballot_line
        from declarations
        where user_id = ${recipientId}::uuid and office_id = any(${sql.param(officeIds)}::uuid[])
          and ended_at is null`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      row.office_id,
      {
        isPublic: row.is_public,
        nameInAlerts: row.name_in_alerts,
        ballotLine: row.ballot_line,
      },
    ]),
  );
}

/**
 * The render input for rows of one recipient, newest first: a fixed number of queries for the
 * whole set, whatever its size and types. Rows whose target fails its schema, whose office is gone,
 * whose actor has no handle or whose deadline or last day no row states any more are left out; a target that
 * fails logs `notify.push.target_invalid` with the row's id, and an unknown deadline
 * `notify.push.skipped` `deadline_unknown`. `now` tells which filing tracks have closed. A
 * suspension notice while the support address is not known is left out with `notify.push.skipped`
 * `no_support_email`: its sentence names that address.
 */
export async function loadPushRows(
  db: Db,
  recipientId: string,
  rows: readonly StoredNotification[],
  log: Logger,
  now: Date,
  flags: FlagReader | null = null,
): Promise<PushRow[]> {
  const parsed: Parsed[] = [];
  for (const row of [...rows].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))) {
    const read = parseRow(row);
    if (read === null) {
      log.warn('notify.push.target_invalid', { notificationId: row.id });
    } else {
      parsed.push(read);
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
  const [offices, handles, declared, suspendedReason, people, votes, totals, elections, endDays] =
    await Promise.all([
      loadOffices(db, officeIds),
      loadHandles(db, actorIds),
      loadOpenDeclarations(db, recipientId, officeIds),
      suspension ? loadSuspendedReason(db, recipientId) : Promise.resolve(null),
      loadPeople(db, personIds),
      loadVoteFacts(db, parsed, flags),
      loadMoneyFacts(db, parsed, flags),
      loadReminderElections(db, electionIds),
      loadEndDays(db, endingOfficeIds),
    ]);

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
        if (row.notice === 'suspended' && supportEmail === null) {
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
        });
        continue;
      }
      case 'public_declaration':
      case 'deadline_reminder':
      case 'deadline_changed':
      case 'government_ends':
      case 'new_filing':
      case 'claim_prompt':
      case 'new_registration':
      case 'new_vote':
      case 'new_money':
        break;
    }
    const office = offices.get(row.officeId);
    if (office === undefined) {
      continue;
    }
    const declaration = declared.get(row.officeId) ?? null;
    const generic = usesGenericAlert(declaration);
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
            generic,
          });
        }
        break;
      }
      case 'deadline_reminder': {
        const today = localDateTimeIn(office.timezone, now).date;
        const deadline = currentDeadline(elections.get(row.electionId), row, declaration, today);
        if (deadline === null) {
          log.info('notify.push.skipped', { reason: 'deadline_unknown' });
          break;
        }
        out.push({
          type: row.type,
          id: row.id,
          electionId: row.electionId,
          closesOn: deadline.closesOn,
          office,
          declared: declaration !== null,
          generic,
        });
        break;
      }
      case 'deadline_changed':
        out.push({ type: row.type, id: row.id, office, generic });
        break;
      case 'government_ends': {
        // A run withdrawn since the row was written, or a day no source states any more.
        const endsOn = endDays.get(row.officeId);
        if (declaration === null || endsOn === undefined) {
          log.info('notify.push.skipped', {
            reason: declaration === null ? 'declaration_ended' : 'end_day_unknown',
          });
          break;
        }
        out.push({ type: row.type, id: row.id, endsOn, office, generic });
        break;
      }
      case 'new_filing': {
        const person = people.get(row.personId);
        if (person !== undefined) {
          out.push({ type: row.type, id: row.id, office, personSlug: person.slug, generic });
        }
        break;
      }
      case 'claim_prompt': {
        const person = people.get(row.personId);
        if (person !== undefined) {
          out.push({
            type: row.type,
            id: row.id,
            candidacyId: row.candidacyId,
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
            generic,
          });
        }
        break;
      }
      case 'new_vote': {
        // A private declaration on the office keeps the vote off the lock screen: the
        // row stays in Activity and is not pushed.
        const person = people.get(row.personId);
        const vote = votes.facts.get(voteKey(row.headlineRollCallId, row.personId));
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
              const name = votes.issueNames.get(issue);
              return name === undefined ? [] : [name];
            }),
            vote,
          });
        }
        break;
      }
      case 'new_money': {
        const person = people.get(row.personId);
        const total = totals.get(moneyKey(row.personId, row.scope, row.cycle));
        if (person !== undefined && total !== undefined && !generic) {
          out.push({
            type: row.type,
            id: row.id,
            office,
            personId: row.personId,
            personSlug: person.slug,
            personName: person.name,
            totalReceiptsCents: total.totalReceiptsCents,
            asOf: total.asOf,
          });
        }
        break;
      }
    }
  }
  return out;
}

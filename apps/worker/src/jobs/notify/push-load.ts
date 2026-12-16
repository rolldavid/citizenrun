import { targetSchemaFor } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { BRAND, SuspendedReasonSchema, usesGenericAlert } from '@citizenrun/shared';
import type { Logger, SuspendedReason } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type {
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

type SocialType = 'like' | 'comment' | 'reply' | 'tag';

// What a row needs from current rows before it can be rendered, once its target parsed.
type Parsed =
  | {
      type: SocialType;
      id: string;
      actorId: string;
      postId: string;
      groupKey: string;
    }
  | { type: 'follow'; id: string; actorId: string; groupKey: string }
  | { type: 'report_outcome'; id: string; reportId: string; outcome: 'actioned' | 'dismissed' }
  | { type: 'public_declaration'; id: string; officeId: string; actorId: string }
  | {
      type: 'deadline_reminder';
      id: string;
      officeId: string;
      electionId: string;
      closesOn: string;
    }
  | { type: 'deadline_changed'; id: string; officeId: string }
  | { type: 'new_filing'; id: string; officeId: string; personId: string }
  | { type: 'claim_prompt'; id: string; officeId: string; personId: string; candidacyId: string }
  | {
      type: 'account_notice';
      id: string;
      notice: PushedNotice;
      subjectType: NoticeSubjectType;
    };

type OpenDeclaration = { isPublic: boolean; nameInAlerts: boolean };

// The notices pushed so far; the two links notices need their person and are not pushed yet.
const PUSHED_NOTICES: ReadonlySet<string> = new Set<PushedNotice>([
  'export_ready',
  'suspended',
  'restored',
  'content_removed',
  'post_failed',
  'profile_reset',
]);

function isPushedNotice(notice: string): notice is PushedNotice {
  return PUSHED_NOTICES.has(notice);
}

// The row's target read with its type's one schema (D-432); null when it fails, or when the row
// cannot be pushed in this milestone (an actor or a group missing, a links notice).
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
    case 'follow': {
      const target = targetSchemaFor('follow').safeParse(row.target);
      return target.success && row.actorId !== null && row.groupKey !== null
        ? { type: 'follow', id: row.id, actorId: row.actorId, groupKey: row.groupKey }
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
          }
        : null;
    }
    case 'deadline_changed': {
      const target = targetSchemaFor('deadline_changed').safeParse(row.target);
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
    case 'account_notice': {
      const target = targetSchemaFor('account_notice').safeParse(row.target);
      return target.success && isPushedNotice(target.data.notice)
        ? {
            type: 'account_notice',
            id: row.id,
            notice: target.data.notice,
            subjectType: target.data.subject_type,
          }
        : null;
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

// The filed people's current slugs, read when sending; index people_pkey.
async function loadPersonSlugs(db: Db, personIds: readonly string[]): Promise<Map<string, string>> {
  if (personIds.length === 0) {
    return new Map();
  }
  const rows = await db.execute<{ id: string; slug: string }>(
    sql`select id, slug from people where id = any(${sql.param(personIds)}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.slug]));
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
  const rows = await db.execute<{ office_id: string; is_public: boolean; name_in_alerts: boolean }>(
    sql`select office_id, is_public, name_in_alerts
        from declarations
        where user_id = ${recipientId}::uuid and office_id = any(${sql.param(officeIds)}::uuid[])
          and ended_at is null`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      row.office_id,
      { isPublic: row.is_public, nameInAlerts: row.name_in_alerts },
    ]),
  );
}

/**
 * The render input for rows of one recipient, newest first: at most five queries for the whole
 * set, whatever its size and types. Rows whose target fails its schema, whose office is gone or
 * whose actor has no handle are left out; a target that fails logs `notify.push.target_invalid`
 * with the row's id. A suspension notice while the support address is not known is left out with
 * `notify.push.skipped` `no_support_email`: its sentence names that address (04 section 4.7).
 */
export async function loadPushRows(
  db: Db,
  recipientId: string,
  rows: readonly StoredNotification[],
  log: Logger,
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
    ...new Set(parsed.flatMap((row) => ('personId' in row ? [row.personId] : []))),
  ];
  const [offices, handles, declared, suspendedReason, personSlugs] = await Promise.all([
    loadOffices(db, officeIds),
    loadHandles(db, actorIds),
    loadOpenDeclarations(db, recipientId, officeIds),
    suspension ? loadSuspendedReason(db, recipientId) : Promise.resolve(null),
    loadPersonSlugs(db, personIds),
  ]);

  const supportEmail = supportAddress();
  const out: PushRow[] = [];
  for (const row of parsed) {
    switch (row.type) {
      case 'like':
      case 'comment':
      case 'reply':
      case 'tag':
      case 'follow': {
        const actorHandle = handles.get(row.actorId);
        if (actorHandle !== undefined) {
          out.push({ ...row, actorHandle });
        }
        continue;
      }
      case 'report_outcome':
        out.push(row);
        continue;
      case 'account_notice':
        if (row.notice === 'suspended' && supportEmail === null) {
          log.info('notify.push.skipped', { reason: 'no_support_email' });
          continue;
        }
        out.push({
          ...row,
          suspendedReason: row.notice === 'suspended' ? suspendedReason : null,
        });
        continue;
      case 'public_declaration':
      case 'deadline_reminder':
      case 'deadline_changed':
      case 'new_filing':
      case 'claim_prompt':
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
      case 'deadline_reminder':
        out.push({
          type: row.type,
          id: row.id,
          electionId: row.electionId,
          closesOn: row.closesOn,
          office,
          declared: declaration !== null,
          generic,
        });
        break;
      case 'deadline_changed':
        out.push({ type: row.type, id: row.id, office, generic });
        break;
      case 'new_filing': {
        const personSlug = personSlugs.get(row.personId);
        if (personSlug !== undefined) {
          out.push({ type: row.type, id: row.id, office, personSlug, generic });
        }
        break;
      }
      case 'claim_prompt': {
        const personSlug = personSlugs.get(row.personId);
        if (personSlug !== undefined) {
          out.push({
            type: row.type,
            id: row.id,
            candidacyId: row.candidacyId,
            office,
            personSlug,
            generic,
          });
        }
        break;
      }
    }
  }
  return out;
}

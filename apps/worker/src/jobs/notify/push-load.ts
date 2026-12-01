import {
  AccountNoticeTargetSchema,
  DeadlineChangedTargetSchema,
  DeadlineReminderTargetSchema,
  PublicDeclarationTargetSchema,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { usesGenericAlert } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { PushOfficeFacts, PushRow } from '../../lib/push-text/render.ts';

/** One stored notification row as J-notify.push reads it. */
export type StoredNotification = {
  id: string;
  type: string;
  actorId: string | null;
  target: unknown;
};

// What a row needs from current rows before it can be rendered, once its target parsed.
type Parsed =
  | { type: 'public_declaration'; id: string; officeId: string; actorId: string }
  | {
      type: 'deadline_reminder';
      id: string;
      officeId: string;
      electionId: string;
      closesOn: string;
    }
  | { type: 'deadline_changed'; id: string; officeId: string }
  | { type: 'account_notice'; id: string; notice: 'export_ready' };

type OpenDeclaration = { isPublic: boolean; nameInAlerts: boolean };

// The row's target read with its type's schema; null when it fails, or when the row cannot be
// pushed in this milestone (an actor missing, a notice other than the export).
function parseRow(row: StoredNotification): Parsed | null {
  switch (row.type) {
    case 'public_declaration': {
      const target = PublicDeclarationTargetSchema.safeParse(row.target);
      return target.success && row.actorId !== null
        ? { type: row.type, id: row.id, officeId: target.data.office_id, actorId: row.actorId }
        : null;
    }
    case 'deadline_reminder': {
      const target = DeadlineReminderTargetSchema.safeParse(row.target);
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
      const target = DeadlineChangedTargetSchema.safeParse(row.target);
      return target.success
        ? { type: row.type, id: row.id, officeId: target.data.office_id }
        : null;
    }
    case 'account_notice': {
      const target = AccountNoticeTargetSchema.safeParse(row.target);
      return target.success && target.data.notice === 'export_ready'
        ? { type: row.type, id: row.id, notice: target.data.notice }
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
 * The render input for rows of one recipient, newest first: three queries for the whole set.
 * Rows whose target fails its schema, whose office is gone or whose actor has no handle are left
 * out; a target that fails logs `notify.push.target_invalid` with the row's id.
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
    ...new Set(parsed.flatMap((row) => (row.type === 'account_notice' ? [] : [row.officeId]))),
  ];
  const actorIds = [
    ...new Set(parsed.flatMap((row) => (row.type === 'public_declaration' ? [row.actorId] : []))),
  ];
  const [offices, handles, declared] = await Promise.all([
    loadOffices(db, officeIds),
    loadHandles(db, actorIds),
    loadOpenDeclarations(db, recipientId, officeIds),
  ]);

  const out: PushRow[] = [];
  for (const row of parsed) {
    if (row.type === 'account_notice') {
      out.push(row);
      continue;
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
    }
  }
  return out;
}

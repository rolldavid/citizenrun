// What each notification row stores in `actor_id`, `target`, `group_key` and
// `dedupe_key` (D-432): the worker writes rows only through these builders, and the API reads
// targets only through these schemas. Target keys are snake_case ids and small scalars, never text.
import {
  AccountNoticeKindSchema,
  AdminAlertKindSchema,
  DeadlineChangeSchema,
} from '@citizenrun/shared';
import type { AccountNoticeKind, AdminAlertKind, DeadlineChange } from '@citizenrun/shared';
import { z } from 'zod';

/** The days before a filing deadline at which J-notify.deadlines reminds. */
export const REMINDER_THRESHOLDS = [30, 14, 7, 3, 1] as const;
export type ReminderThreshold = (typeof REMINDER_THRESHOLDS)[number];

const MAX_REMINDER_DAYS = 30;
// The changes one `deadline_changed` event carries (NotifyEventSchema).
const MAX_CHANGES = 20;

const Id = z.uuid();
const IsoDate = z.iso.date();
const LocalTime = z.string().regex(/^\d{2}:\d{2}$/);
// A changed value: a date, an `HH:MM` time, an integer, or null for text fields and unknown values.
const ChangeValue = z.union([IsoDate, LocalTime, z.number().int()]).nullable();
const ReminderThresholdSchema = z.union(REMINDER_THRESHOLDS.map((value) => z.literal(value)));

export const PublicDeclarationTargetSchema = z
  .object({ type: z.literal('declaration'), id: Id, office_id: Id })
  .strict();
export type PublicDeclarationTarget = z.infer<typeof PublicDeclarationTargetSchema>;

export const DeadlineReminderTargetSchema = z
  .object({
    type: z.literal('election'),
    id: Id,
    office_id: Id,
    // Null for a followed office.
    declaration_id: Id.nullable(),
    days: z.number().int().min(0).max(MAX_REMINDER_DAYS),
    threshold: ReminderThresholdSchema,
    closes_on: IsoDate,
    closes_time: LocalTime.nullable(),
  })
  .strict();
export type DeadlineReminderTarget = z.infer<typeof DeadlineReminderTargetSchema>;

export const DeadlineChangedTargetSchema = z
  .object({
    // `office` only when the office has no election to name.
    type: z.enum(['election', 'office']),
    id: Id,
    office_id: Id,
    declaration_id: Id,
    // Null for an admin correction, which has no bundle.
    bundle_id: Id.nullable(),
    fields: z.array(DeadlineChangeSchema.shape.field).min(1).max(MAX_CHANGES),
    old: z.array(ChangeValue).min(1).max(MAX_CHANGES),
    new: z.array(ChangeValue).min(1).max(MAX_CHANGES),
  })
  .strict()
  .refine(
    (target) =>
      target.old.length === target.fields.length && target.new.length === target.fields.length,
    { message: 'fields, old and new have one element per change' },
  );
export type DeadlineChangedTarget = z.infer<typeof DeadlineChangedTargetSchema>;

export const AccountNoticeSubjectTypeSchema = z.enum([
  'user',
  'post',
  'comment',
  'declaration',
  'export',
  'person',
]);
export type AccountNoticeSubjectType = z.infer<typeof AccountNoticeSubjectTypeSchema>;

export const AccountNoticeTargetSchema = z
  .object({
    type: z.literal('user'),
    id: Id,
    notice: AccountNoticeKindSchema,
    subject_type: AccountNoticeSubjectTypeSchema,
    subject_id: Id,
  })
  .strict();
export type AccountNoticeTarget = z.infer<typeof AccountNoticeTargetSchema>;

export const AdminAlertSubjectTypeSchema = z.enum([
  'report',
  'removal_request',
  'post',
  'comment',
  'legal_hold',
  'record_report',
]);
export type AdminAlertSubjectType = z.infer<typeof AdminAlertSubjectTypeSchema>;

export const AdminAlertTargetSchema = z
  .object({
    type: z.literal('queue'),
    id: Id,
    alert: AdminAlertKindSchema,
    subject_type: AdminAlertSubjectTypeSchema,
  })
  .strict();
export type AdminAlertTarget = z.infer<typeof AdminAlertTargetSchema>;

/** The notification types whose rows these builders write. */
export type StoredNotificationType =
  | 'public_declaration'
  | 'deadline_reminder'
  | 'deadline_changed'
  | 'account_notice'
  | 'admin_alert';

/** One notification row's stored columns, before its id and recipient are chosen. */
export type NotificationRowInput = {
  type: StoredNotificationType;
  actorId: string | null;
  target: Record<string, unknown>;
  groupKey: null;
  dedupeKey: string;
  pinned: boolean;
};

// The account notices that can recur on one subject carry the UTC date in their dedupe key (D-432).
const DATED_NOTICES: ReadonlySet<AccountNoticeKind> = new Set([
  'suspended',
  'restored',
  'profile_reset',
  'links_approved',
  'links_rejected',
]);

/** The row a public declaration gives each recipient; the declarer is the actor. Throws on a bad id. */
export function publicDeclarationRow(input: {
  declarationId: string;
  officeId: string;
  declarerId: string;
}): NotificationRowInput {
  const target = PublicDeclarationTargetSchema.parse({
    type: 'declaration',
    id: input.declarationId,
    office_id: input.officeId,
  });
  return {
    type: 'public_declaration',
    actorId: Id.parse(input.declarerId),
    target,
    groupKey: null,
    dedupeKey: `public_declaration:${target.id}`,
    pinned: false,
  };
}

/**
 * The row of one filing-deadline reminder: `days` whole days left (0 to 30) at the reminder
 * `threshold`; `declarationId` null for a followed office, `closesTime` null when not sourced.
 * Throws on a value its schema refuses.
 */
export function deadlineReminderRow(input: {
  electionId: string;
  officeId: string;
  declarationId: string | null;
  days: number;
  threshold: ReminderThreshold;
  closesOn: string;
  closesTime: string | null;
}): NotificationRowInput {
  const target = DeadlineReminderTargetSchema.parse({
    type: 'election',
    id: input.electionId,
    office_id: input.officeId,
    declaration_id: input.declarationId,
    days: input.days,
    threshold: input.threshold,
    closes_on: input.closesOn,
    closes_time: input.closesTime,
  });
  return {
    type: 'deadline_reminder',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `deadline:${target.id}:filing:${String(target.threshold)}`,
    pinned: false,
  };
}

/**
 * The pinned row of a changed deadline or requirement: the changes as three parallel arrays in
 * the event's order. With `bundleId` null (an admin correction) the dedupe key carries `utcDate`,
 * the caller's UTC `YYYY-MM-DD`. Throws on a value its schema refuses.
 */
export function deadlineChangedRow(input: {
  targetType: 'election' | 'office';
  targetId: string;
  officeId: string;
  declarationId: string;
  bundleId: string | null;
  changes: readonly DeadlineChange[];
  utcDate: string;
}): NotificationRowInput {
  const target = DeadlineChangedTargetSchema.parse({
    type: input.targetType,
    id: input.targetId,
    office_id: input.officeId,
    declaration_id: input.declarationId,
    bundle_id: input.bundleId,
    fields: input.changes.map((change) => change.field),
    old: input.changes.map((change) => change.old),
    new: input.changes.map((change) => change.new),
  });
  const suffix = target.bundle_id ?? IsoDate.parse(input.utcDate);
  return {
    type: 'deadline_changed',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `deadline_changed:${target.declaration_id}:${suffix}`,
    pinned: true,
  };
}

/**
 * The row of a notice about the recipient's own account. The kinds that can recur on one subject
 * append `utcDate`, the caller's UTC `YYYY-MM-DD`, to the dedupe key. Throws on a bad value.
 */
export function accountNoticeRow(input: {
  recipientId: string;
  kind: AccountNoticeKind;
  subjectType: AccountNoticeSubjectType;
  subjectId: string;
  utcDate: string;
}): NotificationRowInput {
  const target = AccountNoticeTargetSchema.parse({
    type: 'user',
    id: input.recipientId,
    notice: input.kind,
    subject_type: input.subjectType,
    subject_id: input.subjectId,
  });
  const base = `account_notice:${target.notice}:${target.subject_id}`;
  return {
    type: 'account_notice',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: DATED_NOTICES.has(target.notice) ? `${base}:${IsoDate.parse(input.utcDate)}` : base,
    pinned: false,
  };
}

// The admin alerts that J-reports.sla and the dispute clock repeat once a day carry the UTC date.
const DATED_ADMIN_ALERTS: ReadonlySet<AdminAlertKind> = new Set([
  'removal_overdue',
  'cybertip_task',
  'record_report_overdue',
]);

/**
 * The row of an alert to one admin: the subject's queue target and no actor. `removal_due` takes
 * its window (`12h` or `2h`), which the caller reads from the request's due time; the kinds
 * repeated daily append `utcDate`, the caller's UTC `YYYY-MM-DD`. Throws on a bad value.
 */
export function adminAlertRow(input: {
  kind: AdminAlertKind;
  subjectType: AdminAlertSubjectType;
  subjectId: string;
  utcDate: string;
  window: '12h' | '2h' | null;
}): NotificationRowInput {
  const target = AdminAlertTargetSchema.parse({
    type: 'queue',
    id: input.subjectId,
    alert: input.kind,
    subject_type: input.subjectType,
  });
  const base = `admin_alert:${target.alert}:${target.id}`;
  let dedupeKey = base;
  if (target.alert === 'removal_due') {
    if (input.window === null) {
      throw new Error('A removal_due alert needs its window');
    }
    dedupeKey = `${base}:${input.window}`;
  } else if (DATED_ADMIN_ALERTS.has(target.alert)) {
    dedupeKey = `${base}:${IsoDate.parse(input.utcDate)}`;
  }
  return {
    type: 'admin_alert',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey,
    pinned: false,
  };
}
